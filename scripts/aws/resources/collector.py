"""Persist process spans and join queued workflow lifetimes to a bounded host sampler."""
import json
import logging
import os
import sqlite3
import time
from pathlib import Path
from datetime import datetime, timezone

import psycopg
from psycopg.rows import dict_row

log = logging.getLogger("resource-collector")
directory = Path(os.environ["EDUFLOW_RESOURCE_SPOOL"])
state = directory.parent / "resource-collector"
state.mkdir(mode=0o700, exist_ok=True)
cache = sqlite3.connect(state / "host.sqlite")
cache.execute("pragma journal_mode=wal")
cache.execute("pragma synchronous=normal")
cache.execute("create table if not exists host(t real primary key, ticks integer, idle integer, used integer)")


def sample_host():
    with open("/proc/stat") as f:
        ticks = list(map(int, f.readline().split()[1:9]))
    mem = {x.split(":")[0]: int(x.split()[1]) for x in Path("/proc/meminfo").read_text().splitlines()
           if x.startswith(("MemTotal:", "MemAvailable:"))}
    now = time.time()
    cache.execute("insert or replace into host values(?,?,?,?)",
                  (now, sum(ticks), sum(ticks[3:5]), (mem["MemTotal"]-mem["MemAvailable"])*1024))
    cache.commit()
    return now


def busy(first, last):
    total = sum(last)-sum(first)
    return round(100*(1-(sum(last[3:5])-sum(first[3:5]))/total), 3) if total > 0 else None


def process_gone(row):
    if time.time()-row["observed"] < 10:
        return False
    try:
        # Also catch PID reuse after a process or the entire host restarts.
        fields = Path("/proc/{}/stat".format(int(row["pid"]))).read_text().rsplit(")",1)[1].split()
        boot = next(int(x.split()[1]) for x in Path("/proc/stat").read_text().splitlines() if x.startswith("btime "))
        return boot + int(fields[19])/os.sysconf("SC_CLK_TCK") > row["started"]+2
    except (FileNotFoundError, ProcessLookupError):
        return True


def store_span(db, path):
    r = json.loads(path.read_text())
    lost = not r["final"] and process_gone(r)
    final = r["final"] or lost
    at = lambda v: datetime.fromtimestamp(v, timezone.utc)
    vals = (r["span"],r["surface"],r["execution"],r["owner"],r["session"],at(r.get("received",r["started"])),
            at(r["started"]),at(r["observed"]),final,r["final"],"process_lost" if lost else r["status"],r["scope"],
            r["cpu_us"],r["rss_start"],r["rss_peak"],r["rss_end"],busy(r["host_start"],r["host_end"]),r["host_mem_peak"],r["pid"],r.get("phase","execution"))
    db.execute("""insert into public.execution_resource_spans
      (span_id,surface,execution_id,owner_user_id,session_id,received_at,started_at,observed_at,final,complete,result,scope,
       cpu_us,rss_start_bytes,rss_peak_bytes,rss_end_bytes,host_cpu_busy_pct,host_used_memory_peak_bytes,executor_pid,phase)
      values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
      on conflict(span_id) do update set execution_id=excluded.execution_id,session_id=excluded.session_id,
      observed_at=excluded.observed_at,final=excluded.final,complete=excluded.complete,result=excluded.result,
      cpu_us=excluded.cpu_us,rss_peak_bytes=excluded.rss_peak_bytes,rss_end_bytes=excluded.rss_end_bytes,
      host_cpu_busy_pct=excluded.host_cpu_busy_pct,host_used_memory_peak_bytes=excluded.host_used_memory_peak_bytes
      where not execution_resource_spans.final and execution_resource_spans.observed_at<=excluded.observed_at""",vals)
    if final:
        path.unlink(missing_ok=True)


def store_windows(db, now):
    windows=db.execute("""select run_id,extract(epoch from started_at)::float8 a,extract(epoch from finished_at)::float8 b
        from public.workflow_resource_windows where coverage='pending' and finished_at<to_timestamp(%s)
        order by finished_at limit 100""",(now-1,)).fetchall()
    for w in windows:
        first=cache.execute("select * from host where t<=? order by t desc limit 1",(w["a"],)).fetchone()
        last=cache.execute("select * from host where t>=? order by t limit 1",(w["b"],)).fetchone()
        pct=peak=None
        if first and last:
            peak,gap=cache.execute("""select max(used),max(t-prev) from (select used,t,lag(t) over(order by t) prev
              from host where t between ? and ?)""",(first[0],last[0])).fetchone()
            total=last[1]-first[1]
            if total>0 and (gap or 0)<=4 and w["a"]-first[0]<=3 and last[0]-w["b"]<=3:
                pct=round(100*(1-(last[2]-first[2])/total),3)
        db.execute("update public.workflow_resource_windows set coverage=%s,host_cpu_busy_pct=%s,host_used_memory_peak_bytes=%s where run_id=%s",
                   ("sampled" if pct is not None else "sampling_gap",pct,peak if pct is not None else None,w["run_id"]))


def main():
    db=None
    last_prune=next_db=0
    while True:
        now=sample_host()
        if now-last_prune>=3600:
            cache.execute("delete from host where t<?",(now-7*86400,));cache.commit();last_prune=now
        if now>=next_db:
            try:
                if db is None:
                    db=psycopg.connect((state/"db-uri").read_text().strip(),autocommit=True,connect_timeout=3,
                                       options="-c statement_timeout=5000 -c lock_timeout=2000",row_factory=dict_row)
                for path in directory.glob("*.json"):
                    try:store_span(db,path)
                    except psycopg.errors.ForeignKeyViolation:
                        # A deleted account no longer owns an operational record.
                        path.unlink(missing_ok=True)
                    except (json.JSONDecodeError,KeyError,ValueError) as e:log.warning("Invalid span %s %s",path.stem,type(e).__name__)
                store_windows(db,now)
                next_db=now+2
            except psycopg.Error as e:
                if db:db.close()
                db=None;next_db=now+5;log.error("Storage retry: %s %s",type(e).__name__,e.sqlstate)
        time.sleep(max(.1,1-(time.time()-now)))


if __name__=="__main__":
    logging.basicConfig(level=logging.INFO)
    main()
