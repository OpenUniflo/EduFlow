"""Bounded tool and model stages for a reusable, declaratively configured Agent."""
import asyncio
import re
import uuid
import json
from .contracts import ExecutionError, bind, predicate, validate_value

_STEP_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,63}\Z")
_RETRY_CATEGORIES = {"timeout", "rate_limit", "tool", "provider"}


def validate_agent(node, snapshot, environment_checks):
    from .compiler import binding_check, predicate_check
    from .registry import LLM_CONFIG, NODE_DESCRIPTORS

    config = node["config"]
    agent = config["agent"]
    if not isinstance(agent, dict) or set(agent) != {"steps", "outputs"}:
        raise ExecutionError("INVALID_AGENT", "An Agent requires steps and output mappings")
    steps, outputs = agent["steps"], agent["outputs"]
    if not isinstance(steps, list) or not 1 <= len(steps) <= 24 or not isinstance(outputs, dict):
        raise ExecutionError("INVALID_AGENT", "An Agent supports 1–24 ordered steps")
    if set(config.get("authoring", {})) & {"retry", "cache", "errorHandler"}:
        raise ExecutionError("INVALID_AGENT", "Configure retries and fallback on the Agent step")
    tool_catalog = {tool["ref"]: tool for tool in snapshot.get("tools", [])}
    operations = snapshot["operations"]
    memory_schema = next(d["configSchema"] for d in NODE_DESCRIPTORS if d["type"] == "core.memory")
    model_schema = {**LLM_CONFIG, "properties": {k:v for k,v in LLM_CONFIG["properties"].items() if k != "agent"}}
    seen = set()
    mutations = 0
    models = 0
    for step in steps:
        if not isinstance(step, dict) or not isinstance(step.get("id"),str) or not _STEP_NAME.fullmatch(step["id"]) or step["id"] in seen:
            raise ExecutionError("INVALID_AGENT", "Agent step IDs must be unique")
        seen.add(step["id"])
        kind = step.get("kind")
        if not isinstance(kind,str):
            raise ExecutionError("INVALID_AGENT", "Invalid Agent step kind")
        extra = {"model": {"prompt", "structuredOutput", "attempts", "fallback"},
                 "tool": {"toolRef", "attempts", "fallback", "timeoutMs"},
                 "transform": {"operation"}, "memory": {"config"},
                 }.get(kind)
        if extra is None or set(step)-({"id","kind","when","inputs"} | extra):
            raise ExecutionError("INVALID_AGENT", "Agent step type or settings are unsupported")
        if "when" in step: predicate_check(step["when"])
        parameters = step.get("inputs", {})
        if not isinstance(parameters, dict):
            raise ExecutionError("INVALID_AGENT", "Agent step inputs must use field bindings")
        for binding in parameters.values():
            binding_check(binding, ("input","state","literal","environment"))
        attempts = step.get("attempts", 1)
        if type(attempts) is not int or not 1 <= attempts <= 2 or "fallback" in step and not isinstance(step["fallback"], dict):
            raise ExecutionError("INVALID_AGENT", "Agent steps allow up to two attempts and an object fallback")
        if kind == "model":
            models += 1
            nested = model_config(config, step)
            validate_value(model_schema, nested, "INVALID_AGENT_MODEL")
            from .prompts import prompt_param_positions
            if {name for name,_ in prompt_param_positions(nested["prompt"])} != set(parameters)-{"history"}:
                raise ExecutionError("INVALID_AGENT_MODEL", "Model prompt and Agent bindings must match")
        elif kind == "tool":
            ref = step.get("toolRef")
            if not isinstance(ref, str) or ref not in config["allowedToolRefs"]:
                raise ExecutionError("TOOL_FORBIDDEN", "Agent tool must be explicitly authorized")
            if "timeoutMs" in step and (type(step["timeoutMs"]) is not int or not 1 <= step["timeoutMs"] <= 120000):
                raise ExecutionError("INVALID_AGENT", "Invalid Agent tool timeout")
            if environment_checks and (
                not (tool := tool_catalog.get(ref)) or not tool.get("available")
                or (attempts > 1 or "fallback" in step) and tool.get("sideEffect") != "read"
            ):
                raise ExecutionError("TOOL_FORBIDDEN", "Retry and fallback require a trusted read tool")
            if environment_checks:
                schema = tool["inputSchema"]
                if set(schema.get("required", [])) - parameters.keys() or (
                    schema.get("additionalProperties") is False and parameters.keys() - schema.get("properties", {}).keys()
                ):
                    raise ExecutionError("INVALID_TOOL_ARGUMENTS", "Agent tool bindings must match the selected tool schema")
                for name, binding in parameters.items():
                    if binding["source"] == "literal":
                        validate_value(schema.get("properties", {}).get(name, {}), binding["value"], "INVALID_TOOL_ARGUMENTS")
        elif kind == "transform" and (not isinstance(step.get("operation"), str) or step["operation"] not in operations):
            raise ExecutionError("UNKNOWN_OPERATION", "Select a built-in Agent operation")
        elif kind == "memory":
            validate_value(memory_schema, step.get("config"), "INVALID_AGENT_MEMORY")
            if step["config"]["scope"] != "workflow" or step["config"]["operation"] == "delete":
                raise ExecutionError("INVALID_AGENT_MEMORY", "Agent memory uses the workflow scope and get or put")
            if step["config"]["operation"] == "put":
                mutations += 1
                if "when" not in step or mutations > 1 or step is not steps[-1]:
                    raise ExecutionError("INVALID_AGENT_MEMORY", "Memory write must be a conditional final step")
    if not models or models > 3:
        raise ExecutionError("INVALID_AGENT", "An Agent supports one to three model steps")
    if set(outputs) & {"messages","toolCalls","text"}:
        raise ExecutionError("INVALID_AGENT", "Agent outputs use names separate from model protocol fields")
    for binding in outputs.values():
        binding_check(binding, ("input","state","literal","environment"))


def model_config(config, step):
    model = {name:config[name] for name in ("providerRef","modelRef","modelParameters")}
    model.update(allowedToolRefs=[], prompt=step.get("prompt",config["prompt"]))
    if fields := step.get("structuredOutput", config.get("structuredOutput")):
        model["structuredOutput"] = fields
    return model


async def execute_agent(executor, node, inputs):
    from .registry import OPERATIONS, transform
    from .session_memory_history import memory_node

    config = node["config"]
    agent = config["agent"]
    state = {}
    usage = {"inputTokens":0,"outputTokens":0}
    variables = executor.env.get("variables", {})
    model_attempt = 0
    for step in agent["steps"]:
        step_id, kind = step["id"], step["kind"]
        if "when" in step and not predicate(step["when"], inputs, state):
            continue
        await executor.guard()
        parameters = bind(step.get("inputs", {}), inputs, state, variables)
        executor.assert_no_secrets(parameters)
        if kind == "transform":
            operation = step["operation"]
            shape = OPERATIONS[operation]
            validate_value(shape["inputSchema"], parameters, "INVALID_AGENT_INPUT")
            state[step_id] = transform(operation, parameters)
            validate_value(shape["outputSchema"], state[step_id], "INVALID_AGENT_OUTPUT")
            continue
        if kind == "memory":
            state[step_id] = await memory_node(executor, {"config":step["config"]}, parameters)
            continue
        for attempt in range(1, step.get("attempts",1)+1):
            try:
                if kind == "tool":
                    ref = step["toolRef"]
                    tool = next(t for t in executor.env["tools"] if t["ref"] == ref)
                    timeout = step.get("timeoutMs")
                    messages = await executor.tools(
                        [{"id":str(uuid.uuid4()),"name":tool["name"],"arguments":parameters}],
                        [ref],
                        timeout_seconds=timeout / 1000 if timeout is not None else None, stage=step_id,
                    )
                    result = {"result":json.loads(messages[0]["content"][0]["text"]), "status":"ok"}
                else:
                    model_attempt += 1
                    trace = {"stage":step_id,"attempt":model_attempt,"stageAttempt":attempt}
                    await executor.event("node.attempt.started", trace)
                    try:
                        result, tokens = await asyncio.wait_for(
                            executor.llm({**node,"config":model_config(config, step)}, parameters),
                            timeout=executor.remaining(),
                        )
                    except asyncio.TimeoutError as error:
                        raise ExecutionError("MODEL_TIMEOUT","Agent model step timed out","timeout") from error
                    for name in usage: usage[name] += tokens.get(name) or 0
                    await executor.event("node.attempt.completed", {**trace,"usage":tokens})
                state[step_id] = result
                break
            except ExecutionError as error:
                if kind == "model":
                    await executor.event("node.attempt.failed", {**trace,"error":error.dto()})
                if error.category not in _RETRY_CATEGORIES or error.effect == "unknown":
                    raise
                if attempt < step.get("attempts", 1):
                    await asyncio.sleep(.35)
                elif "fallback" in step:
                    state[step_id] = step["fallback"]
                else:
                    raise
    output = {"messages":[],"toolCalls":[],"text":""}
    output.update(bind(agent["outputs"], inputs, state, variables))
    return output, usage
