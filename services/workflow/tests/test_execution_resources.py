import asyncio
import json
import uuid

from eduflow_workflow.execution_resource import observe_claim


def test_claim_spans_preserve_identity_and_terminal_coverage(monkeypatch, tmp_path):
    monkeypatch.setenv("EDUFLOW_RESOURCE_SPOOL", str(tmp_path))
    run, owner = str(uuid.uuid4()), str(uuid.uuid4())
    claim = {"run": {"run_id": run, "owner_user_id": owner}}

    async def check():
        async with observe_claim(claim, isolated=True) as result:
            await asyncio.sleep(.01)
            result["status"] = "success"
        try:
            async with observe_claim(claim, isolated=True, phase="evaluation"):
                raise RuntimeError("test")
        except RuntimeError:
            pass

    asyncio.run(check())
    spans = [json.loads(path.read_text()) for path in tmp_path.glob("*.json")]
    assert len(spans) == 2
    assert {row["phase"]: row["status"] for row in spans} == {"execution": "success", "evaluation": "interrupted"}
    for row in spans:
        assert row["execution"] == run and row["owner"] == owner and row["final"]
        assert row["scope"] == "single_claim_worker"
        assert row["rss_peak"] >= row["rss_start"] > 0
        assert row["observed"] >= row["started"] and row["cpu_us"] >= 0
