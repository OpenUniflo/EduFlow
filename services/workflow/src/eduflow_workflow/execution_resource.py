"""Per-claim Linux counters. The daemon executes one claim at a time."""
import asyncio
import contextlib
import json
import logging
import os
import resource
import time
import uuid
from pathlib import Path

log = logging.getLogger(__name__)


def process_cpu_us():
    usage = resource.getrusage(resource.RUSAGE_SELF)
    return round((usage.ru_utime + usage.ru_stime) * 1_000_000)


def rss():
    return int(Path("/proc/self/statm").read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE")


def host_sample():
    with open("/proc/stat") as handle:
        ticks = list(map(int, handle.readline().split()[1:9]))
    values = {row.split(":")[0]: int(row.split()[1]) for row in Path("/proc/meminfo").read_text().splitlines()
              if row.startswith(("MemTotal:", "MemAvailable:"))}
    return ticks, (values["MemTotal"] - values["MemAvailable"]) * 1024


@contextlib.asynccontextmanager
async def observe_claim(claim, isolated=False, phase="execution"):
    directory = os.environ.get("EDUFLOW_RESOURCE_SPOOL")
    result = {}
    if not directory:
        yield result
        return
    span = str(uuid.uuid4())
    path = Path(directory) / (span + ".json")
    tmp = path.with_suffix(".new")
    run = claim["run"]
    started = time.time()
    try:
        first_cpu = process_cpu_us()
        first_rss = rss()
        first_host, host_peak = host_sample()
    except (OSError, ValueError, KeyError) as exc:
        log.warning("resource sampler unavailable: %s", type(exc).__name__)
        yield result
        return
    peak = first_rss
    warned = False

    def capture(final):
        nonlocal peak, host_peak, warned
        try:
            last = rss()
            peak = max(last, peak)
            ticks, used = host_sample()
            host_peak = max(host_peak, used)
            row = dict(span=span, surface="workflow", phase=phase, execution=run["run_id"], session=None,
                       owner=run["owner_user_id"], pid=os.getpid(), started=started, observed=time.time(),
                       final=final, status=result.get("status", "interrupted") if final else "running",
                       scope="single_claim_worker" if isolated else "shared_worker_process",
                       cpu_us=process_cpu_us()-first_cpu, rss_start=first_rss, rss_peak=peak, rss_end=last,
                       host_start=first_host, host_end=ticks, host_mem_peak=host_peak)
            tmp.write_text(json.dumps(row))
            os.replace(tmp, path)
        except (OSError, ValueError, KeyError) as exc:
            if not warned:
                log.warning("resource capture failed for %s: %s", span, type(exc).__name__)
                warned = True

    async def sample():
        while True:
            await asyncio.sleep(0.25)
            capture(False)

    capture(False)
    task = asyncio.create_task(sample())
    try:
        yield result
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        capture(True)
