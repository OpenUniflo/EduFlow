"""Per-request metering for the server-side Workflow model clients."""
import asyncio
import json
import logging
import re
import uuid
from contextlib import asynccontextmanager
from contextvars import ContextVar
from decimal import Decimal, InvalidOperation

import httpx

from .contracts import ExecutionError

_active = ContextVar("workflow_model_usage", default=None)
log = logging.getLogger(__name__)


def _count(value):
    return value if type(value) is int and 0 <= value <= 2**63 - 1 else None


def _identifier(value):
    if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,180}", value):
        return value
    return None


def _provider(url):
    if url.scheme == "https" and url.port in (None, 443):
        return {"api.deepseek.com": "deepseek", "opencode.ai": "opencode"}.get(url.host, "openai-compatible")
    return "openai-compatible"


class ModelUsage:
    def __init__(self, store, owner_id, model, node_id, run_id=None):
        self.store = store
        self.owner_id = owner_id
        self.model = model
        self.node_id = node_id
        self.run_id = run_id
        self.request_id = None
        self._headers = None
        self.http_error_response = None
        self.http_status = None
        self.receipt = {}
        self.finish_reason = None

    async def start(self, request):
        if self.request_id:
            # A second physical dispatch gets its own row, even for an SDK retry.
            await self.finish(ExecutionError("MODEL_REQUEST_RETRIED", "Model request retried"))
        request_id = str(uuid.uuid4())
        await self.store.call("model_request_start", {
            "request_id": request_id, "owner_user_id": self.owner_id, "surface": "workflow",
            "run_id": self.run_id, "node_id": self.node_id, "model": self.model,
            "provider": _provider(request.url), "status": "started",
        })
        self.request_id = request_id
        self._headers = request.headers
        self.http_status = None
        self.http_error_response = None
        self.finish_reason = None
        self.receipt = {}

    def safe_id(self, value):
        identifier = _identifier(value)
        if identifier and self._headers is not None:
            for name, header in self._headers.items():
                if name in ("authorization", "api-key", "x-api-key"):
                    secret = header.removeprefix("Bearer ").strip()
                    if secret and secret in identifier:
                        return None
        return identifier

    def observe_response(self, response):
        self.http_status = response.status_code
        if response.is_error:
            self.http_error_response = response
        identifier = self.safe_id(response.headers.get("x-request-id"))
        if identifier:
            self.receipt["provider_request_id"] = identifier

    def observe(self, payload):
        if not isinstance(payload, dict):
            return
        identifier = self.safe_id(payload.get("id"))
        if identifier:
            self.receipt.setdefault("provider_request_id", identifier)
        for choice in payload.get("choices") or []:
            if isinstance(choice, dict) and choice.get("finish_reason"):
                self.finish_reason = choice["finish_reason"]
        usage = payload.get("usage")
        if not isinstance(usage, dict):
            return
        details = usage.get("prompt_tokens_details") or {}
        if not isinstance(details, dict):
            details = {}
        counts = {
            "input_tokens": usage.get("prompt_tokens"),
            "output_tokens": usage.get("completion_tokens"),
            "cache_read_tokens": usage.get("prompt_cache_hit_tokens", usage.get("cache_read_input_tokens", details.get("cached_tokens"))),
            "cache_miss_tokens": usage.get("prompt_cache_miss_tokens"),
            "cache_write_tokens": usage.get("cache_creation_input_tokens", details.get("cache_write_tokens")),
        }
        for key, value in counts.items():
            if _count(value) is not None:
                self.receipt[key] = value
        # Usage chunks can repeat cumulative counters; the latest receipt wins.
        cost = usage.get("cost")
        currency = usage.get("currency") or usage.get("cost_currency")
        if (type(cost) in (float, int, str) and len(str(cost)) <= 64 and
                isinstance(currency, str) and re.fullmatch(r"[A-Z]{3}", currency)):
            try:
                amount = Decimal(str(cost))
                if amount.is_finite() and amount.as_tuple().exponent >= -24 and 0 <= amount < 10**12:
                    self.receipt.update(cost_amount=str(amount), cost_currency=currency, cost_source="provider")
            except (InvalidOperation, ValueError):
                pass

    async def finish(self, exc):
        if not self.request_id:
            return
        status = "succeeded"
        code = None
        if self.http_status is not None and self.http_status >= 400:
            status, code = "failed", f"HTTP_{self.http_status}"
            # The SDK reads error bodies before raising; only inspect bounded receipts.
            if self.http_error_response is not None:
                try:
                    body = self.http_error_response.content
                    if len(body) <= 65536:
                        self.observe(json.loads(body))
                except (ValueError, httpx.ResponseNotRead):
                    pass
        elif self.finish_reason == "length":
            status, code = "failed", "MODEL_OUTPUT_TRUNCATED"
        elif self.finish_reason in ("error", "content_filter"):
            status, code = "failed", "MODEL_PROVIDER_" + self.finish_reason.upper()
        elif exc is not None:
            code = exc.code if isinstance(exc, ExecutionError) else type(exc).__name__
            interrupted = isinstance(exc, (asyncio.CancelledError, TimeoutError, httpx.TimeoutException)) or code in {
                "RUN_CANCELLED", "RUN_TIMEOUT", "LEASE_LOST", "MODEL_STREAM_INTERRUPTED", "MODEL_RESPONSE_INCOMPLETE",
                "MODEL_TIMEOUT", "APITimeoutError",
            }
            status = "interrupted" if interrupted else "failed"
        await self.store.call("model_request_finish", self.request_id, {
            **self.receipt, "status": status, "error_code": code,
        })
        self.request_id = None


async def before_model_http(request):
    meter = _active.get()
    if meter is not None:
        await meter.start(request)


async def after_model_http(response):
    meter = _active.get()
    if meter is not None:
        meter.observe_response(response)


@asynccontextmanager
async def meter_model(store, owner_id, model, node_id, run_id=None):
    if store is None:
        yield
        return
    meter = ModelUsage(store, owner_id, model, node_id, run_id)
    token = _active.set(meter)
    exc = None
    try:
        yield
    except BaseException as error:
        exc = error
        raise
    finally:
        _active.reset(token)
        if meter.request_id:
            task = asyncio.create_task(meter.finish(exc))
            try:
                await asyncio.shield(task)
            except asyncio.CancelledError:
                await task
                raise
            except Exception as error:
                # Start was durably recorded. Keep the upstream outcome and leave a
                # correlatable operational signal if the final database write fails.
                log.error("Could not finalize model request %s (%s)", meter.request_id, type(error).__name__)


class ReceiptMixin:
    """Read raw receipts before LangChain normalizes counts or rejects a reply."""
    def _convert_chunk_to_generation_chunk(self, chunk, *args, **kwargs):
        meter = _active.get()
        if meter is not None:
            meter.observe(chunk)
        return super()._convert_chunk_to_generation_chunk(chunk, *args, **kwargs)

    def _create_chat_result(self, response, *args, **kwargs):
        meter = _active.get()
        if meter is not None:
            if isinstance(response, dict):
                meter.observe(response)
            elif hasattr(response, "model_dump"):
                meter.observe(response.model_dump(include={"id": True, "usage": True, "choices": {"__all__": {"finish_reason"}}}))
        return super()._create_chat_result(response, *args, **kwargs)
