import argparse
import asyncio
import os
import time
import uuid
from .contracts import ExecutionError
from .storage import Storage
from .interrupts import RunPaused

async def execute_claim(claim, registry, storage, *, stop=None, signal_role="worker", failure_code="WORKER_EXECUTION_FAILED", budget_seconds=None):
    """Execute one already-claimed Run.

    The Daemon Worker and the Vercel Queues push consumer share this boundary. The
    caller owns claiming (``claim`` vs ``claim_run``); this function owns the lease
    heartbeat, ``RunExecution``, ``finish`` and ``pause_run`` handling.
    ``budget_seconds`` bounds a serverless invocation so a long Run is finished as a
    clear failure before the platform kills the function.
    """
    from .operations import publish, signal
    from .runtime import RunExecution
    stop = stop or asyncio.Event()
    run = claim["run"]["run_id"]
    token = claim["token"]

    async def heartbeat():
        while True:
            await asyncio.sleep(5)
            await storage.check(run, token, True)
            if signal_role:
                await publish(signal_role, "draining" if stop.is_set() else "ok")

    beat = asyncio.create_task(heartbeat())
    try:
        execution = RunExecution(claim, registry, storage)
        if budget_seconds is not None:
            execution.deadline = min(execution.deadline, time.monotonic() + max(1.0, budget_seconds))
            task = asyncio.create_task(asyncio.wait_for(execution.run_graph(), timeout=max(1.0, budget_seconds)))
        else:
            task = asyncio.create_task(execution.run_graph())
        done, _ = await asyncio.wait([task, beat], return_when=asyncio.FIRST_COMPLETED)
        if beat in done:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            beat.result()
        output = await task
        await storage.call("finish", run, token, "success", output, None)
        return {"status": "success"}
    except RunPaused as paused:
        await storage.call("pause_run", run, token, paused.interrupts, paused.wait_ms)
        return {"status": "paused", "waitMs": paused.wait_ms}
    except Exception as error:
        if isinstance(error, (asyncio.TimeoutError, TimeoutError)):
            error = ExecutionError(
                "RUN_TIMEOUT",
                "Run exceeded the function execution budget",
                "timeout",
                effect="unknown",
                reason="timeout",
                timeout_ms=int(budget_seconds * 1000) if budget_seconds is not None else None,
            )
        elif not isinstance(error, ExecutionError):
            error = ExecutionError(failure_code, "Workflow execution failed", "infrastructure", effect="unknown")
        try:
            await storage.call("finish", run, token, "cancelled" if error.code == "RUN_CANCELLED" else "failed", None, error.dto())
        except Exception:
            if signal_role:
                signal(signal_role, "error", "STORAGE_UNAVAILABLE")  # Watchdog seals lost-storage runs.
        return {"status": "failed", "error": error.code}
    finally:
        beat.cancel()
        await asyncio.gather(beat, return_exceptions=True)

async def worker(stop=None, *, isolated=False):
    from .operations import signal, publish
    stop = stop or asyncio.Event()
    from .server import registry,refresh
    from .telemetry import record_cache_info
    record_cache_info()
    storage=Storage(os.environ["WORKFLOW_DATABASE_URL"])
    worker_id=str(uuid.uuid4())
    from .queue_wake import QueueWake
    wake = QueueWake(os.environ["WORKFLOW_DATABASE_URL"], os.environ.get('WORKFLOW_QUEUE_NOTIFY') == '1')
    while not stop.is_set():
        try:
            refresh()
            await wake.connect()
            claim=await storage.call("claim",worker_id)
            await publish("worker", "draining" if stop.is_set() else "ok")
            if not claim:
                await wake.wait(3 if os.environ.get("WORKFLOW_DEPLOYMENT_MODE")=="hosted" else .5)
                continue
            from .execution_resource import observe_claim
            async with observe_claim(claim, isolated=isolated) as observation:
                observation.update(await execute_claim(claim, registry, storage, stop=stop, signal_role="worker"))
        except Exception:
            signal("worker", "error", "STORAGE_UNAVAILABLE")
            await asyncio.sleep(2)
    await wake.close()
    await publish("worker", "draining")

WATCHDOG_POLL_SECONDS = 5
REAP_TIMEOUT_SECONDS = 4

async def watchdog():
    from .operations import signal, publish, observe
    from .sandbox import reap
    storage=Storage(os.environ["WORKFLOW_DATABASE_URL"])
    cleanup={'ok':False}
    async def cleanup_loop():
        while True:
            cleanup['ok']=False
            try:
                await asyncio.wait_for(reap(),REAP_TIMEOUT_SECONDS)
                cleanup['ok']=True
            except Exception:
                cleanup['ok']=False
                signal("watchdog", "error", "SANDBOX_REAP_FAILED")
            await asyncio.sleep(WATCHDOG_POLL_SECONDS)
    cleanup_task=asyncio.create_task(cleanup_loop())
    try:
        while True:
            try:
                await storage.call("watchdog")
                await storage.call("p5_sweep")
                # Cleanup failure makes readiness stale, but cannot suspend fencing.
                if cleanup['ok']: await publish("watchdog")
                if os.environ.get('WORKFLOW_DEPLOYMENT_MODE') == 'hosted':
                    await observe(storage)
            except Exception: signal("watchdog", "error", "STORAGE_UNAVAILABLE")
            await asyncio.sleep(WATCHDOG_POLL_SECONDS)
    finally:
        cleanup_task.cancel()
        await asyncio.gather(cleanup_task,return_exceptions=True)

async def serve(port):
    import uvicorn
    from .server import app
    server=uvicorn.Server(uvicorn.Config(app,host="127.0.0.1",port=port,log_level="warning",access_log=False))
    await server.serve()

async def service(port):
    # Compiler/API and executor are independent tasks; watchdog is a separate process.
    from .evaluation_worker import evaluation_worker
    await asyncio.gather(serve(port),worker(),evaluation_worker())

def main():
    parser=argparse.ArgumentParser();parser.add_argument("command",choices=["service","worker","watchdog","compiler","evaluation-worker"]);parser.add_argument("--port",type=int,default=18110)
    args=parser.parse_args()
    from .operations import assert_hosted_configuration
    assert_hosted_configuration()
    async def run():
        if args.command in ("worker", "evaluation-worker"):
            import signal
            stop = asyncio.Event()
            asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stop.set)
            from .evaluation_worker import evaluation_worker
            if args.command == "evaluation-worker":
                await evaluation_worker(stop)
            elif os.environ.get("EDUFLOW_SEPARATE_EVALUATOR") == "1":
                await worker(stop, isolated=True)
            else:
                await asyncio.gather(worker(stop),evaluation_worker(stop))
        else:
            await (service(args.port) if args.command=="service" else serve(args.port) if args.command=="compiler" else watchdog())
    asyncio.run(run())
