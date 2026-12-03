import asyncio
import json

import httpx
import pytest

from eduflow_workflow.contracts import ExecutionError
from eduflow_workflow.extensions import fetch_model_reply
from eduflow_workflow.model_transport import create_model_client
from eduflow_workflow.model_usage import ModelUsage, meter_model
from eduflow_workflow.session_memory_history import stream_model
from eduflow_workflow.tools import model_http_client
from test_extensions_providers import local_env, local_http, local_fixtures
from test_session_memory_history import execution


class Journal:
    def __init__(self):
        self.rows = []

    async def call(self, name, *args):
        self.rows.append((name, args))


def fixture_response(stream, truncated=False):
    receipt = {"prompt_tokens": 22, "completion_tokens": 4, "total_tokens": 26,
               "prompt_tokens_details": {"cached_tokens": 18}, "prompt_cache_miss_tokens": 4,
               "cost": "0.00001", "currency": "USD"}
    first = {"id": "completion-1", "created": 1, "model": "model", "object": "chat.completion"}
    content = {"role": "assistant", "content": "ok"}
    if stream:
        chunks = [{**first, "object": "chat.completion.chunk", "choices": [{"index": 0, "delta": content, "finish_reason": "length" if truncated else "stop"}]},
                  {**first, "object": "chat.completion.chunk", "choices": [], "usage": receipt}]
        return 200, (''.join("data: "+json.dumps(chunk)+"\n\n" for chunk in chunks)+"data: [DONE]\n\n").encode(), {"Content-Type": "text/event-stream"}
    return 200, json.dumps({**first, "choices": [{"index": 0, "message": content, "finish_reason": "stop"}], "usage": receipt}).encode(), {"x-request-id": "request-1"}


@pytest.mark.parametrize("stream,truncated", [(False, False), (True, False), (True, True)])
async def test_receipt_survives_sdk_and_output_validation(local_fixtures, stream, truncated):
    journal = Journal()
    def handler(request, body):
        assert journal.rows[0][0] == "model_request_start"
        return fixture_response(stream, truncated)
    with local_http(handler) as base:
        env = local_env()
        provider = {"baseUrl": base, "adapter": "openai"}
        async def call():
            async with meter_model(journal, "student", "model", "node", "run"):
                if not stream:
                    return await fetch_model_reply(provider, "model", "sample", env)
                async with model_http_client(base, env) as client:
                    sdk = create_model_client(provider, "model", env, "s", 32, 10, http_client=client)
                    return await stream_model(execution(), sdk, [])
        if truncated:
            with pytest.raises(ExecutionError, match="output limit"):
                await call()
        else:
            await call()
    (start, (row,)), (finish, (key, outcome)) = journal.rows
    assert (start, finish, row["request_id"]) == ("model_request_start", "model_request_finish", key)
    assert row["provider"] == "openai-compatible"
    assert outcome == {"status": "failed" if truncated else "succeeded",
                       "error_code": "MODEL_OUTPUT_TRUNCATED" if truncated else None,
                       "provider_request_id": "completion-1" if stream else "request-1",
                       "input_tokens": 22, "output_tokens": 4, "cache_read_tokens": 18, "cache_miss_tokens": 4,
                       "cost_amount": "0.00001", "cost_currency": "USD", "cost_source": "provider"}


async def test_cancellation_and_transport_retry_keep_separate_rows_without_inventing_missing_counts():
    journal = Journal()
    req = httpx.Request("POST", "https://opencode.ai/inference/go/openai/v1/chat/completions")
    with pytest.raises(asyncio.CancelledError):
        async with meter_model(journal, "student", "beam-free", "node", "run"):
            from eduflow_workflow.model_usage import after_model_http, before_model_http
            await before_model_http(req)
            await after_model_http(httpx.Response(429))
            await before_model_http(req)
            raise asyncio.CancelledError()
    assert journal.rows[0][1][0]["provider"] == "opencode"
    assert journal.rows[0][1][0]["request_id"] != journal.rows[2][1][0]["request_id"]
    assert journal.rows[1][1][1] == {"status":"failed", "error_code":"HTTP_429"}
    assert journal.rows[3][1][1] == {"status":"interrupted", "error_code":"CancelledError"}


async def test_missing_receipts_and_spoofed_catalog_names_do_not_receive_provider_tariffs():
    journal = Journal()
    meter = ModelUsage(journal,"student","beam-free","node")
    await meter.start(httpx.Request("POST","https://opencode.ai.example/v1/chat/completions"))
    meter.observe({"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":0,"completion_tokens":None}})
    await meter.finish(None)
    assert journal.rows[0][1][0]["provider"] == "openai-compatible"
    assert journal.rows[1][1][1] == {"status":"succeeded","error_code":None,"input_tokens":0}
