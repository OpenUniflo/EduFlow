import pytest

from eduflow_workflow.contracts import DEPENDENCY_MANIFEST, ExecutionError
from eduflow_workflow.interrupts import interaction_check
from eduflow_workflow.node_responsibilities import enforce_responsibilities, responsibility_issues
from eduflow_workflow.references import ReferenceSet
from eduflow_workflow.registry import Registry
from test_contracts import sample
from test_runtime import execution


def confirmation():
    return {
        "id": "a", "label": "确认", "type": "core.confirm", "typeVersion": 1, "inputs": {}, "writes": {},
        "config": {"authoring": {"interrupt": {
            "title": "继续？", "submitLabel": "确定", "schema": {"type": "object", "properties": {}}, "resumeWrites": {},
        }}},
    }


def test_confirmation_cannot_contain_a_second_execution():
    node = confirmation()
    interaction_check(sample(), node)
    node["inputs"]["value"] = {"source": "literal", "value": True}
    with pytest.raises(ExecutionError, match="人工确认"):
        interaction_check(sample(), node)


@pytest.mark.parametrize("embedded", [False, True])
def test_admission_rejects_composite_nodes_at_their_graph_path(monkeypatch, embedded):
    monkeypatch.delenv("WORKFLOW_REPORT_COMPOSITE_ONLY", raising=False)
    graph = sample()
    graph["revision"] = 1
    graph["nodes"][1]["config"]["authoring"] = {"command": {"enabled": True, "destinations": ["e"]}}
    root = sample()
    root["nodes"][1].update(type="core.subgraph", config={"graph": graph} if embedded else {
        "workflowRef": {"workflowId": graph["workflowId"], "revision": 1}, "environmentRef": "test",
    })
    references = ReferenceSet.from_snapshot({
        "version": 1, "rootEnvironmentRef": "test", "targets": [
            {"workflowId": graph["workflowId"], "revision": 1, "environmentRef": "test", "definition": graph},
        ],
    })
    issues = responsibility_issues(root, references)
    assert next(issue for issue in issues if issue["code"] == "COMPOSITE_NODE_CONFIGURATION")["graphPath"] == ["a"]
    if embedded:
        assert issues[0]["pointer"] == "/nodes/a/config/graph"
        with pytest.raises(ExecutionError) as strict:
            enforce_responsibilities(root, references)
        assert strict.value.code == "EMBEDDED_SUBGRAPH_UNSUPPORTED"
        assert strict.value.dto()["graphPath"] == []
        assert strict.value.dto()["nodeId"] == "a"
        return
    with pytest.raises(ExecutionError) as caught:
        enforce_responsibilities(root, references)
    assert caught.value.dto()["nodeId"] == "a"
    assert caught.value.dto()["graphPath"] == ["a"]


@pytest.mark.parametrize("effect", ["none", "unknown"])
async def test_failure_outlet_preserves_safe_code_and_only_routes_recoverable_errors(effect):
    graph = sample()
    graph["state"]["schema"]["properties"]["failure"] = {"type": "string"}
    graph["state"]["initial"]["failure"] = ""
    graph["outputSchema"]["properties"]["failure"] = {"type": "string"}
    graph["outputBindings"]["failure"] = {"source": "state", "pointer": "/failure", "onMissing": {"mode": "error"}}
    graph["nodes"][1]["config"]["authoring"] = {"failureOutlet": True, "failureCodeField": "failure"}
    graph["transitions"].append({"id": "handled", "from": "a", "to": "e", "outlet": "failure"})
    runner = execution(graph)
    process_node = runner._process_node

    async def fail_selected(node, resolved, state, context):
        if node["id"] == "a":
            raise ExecutionError("TEST_TIMEOUT", "fixture timeout", "timeout", effect=effect)
        return await process_node(node, resolved, state, context)

    runner._process_node = fail_selected
    if effect == "unknown":
        with pytest.raises(ExecutionError, match="fixture timeout"):
            await runner.run_graph()
    else:
        result = await runner.run_graph()
        assert result["failure"] == "TEST_TIMEOUT"


def test_checkpoint_catalog_compatibility_requires_the_approved_executor(monkeypatch):
    runner = execution(sample())
    registry = Registry()
    current = registry.snapshot(runner.env)
    prior = {
        **current,
        "dependencyManifest": {**DEPENDENCY_MANIFEST, "executorDigest": "a" * 64},
        "nodes": [node for node in current["nodes"] if node["type"] != "core.confirm"],
    }
    monkeypatch.delenv("WORKFLOW_COMPATIBLE_CHECKPOINT_EXECUTORS", raising=False)
    assert registry.snapshot(runner.env, admitted=prior)["digest"] == current["digest"]
    monkeypatch.setenv("WORKFLOW_COMPATIBLE_CHECKPOINT_EXECUTORS", "a" * 64)
    adapted = registry.snapshot(runner.env, admitted=prior)
    assert adapted["nodes"] == prior["nodes"]
    assert adapted["dependencyManifest"] == prior["dependencyManifest"]
    assert adapted["tools"] == current["tools"]


@pytest.mark.parametrize(("error", "status"), [
    (None, "ok"),
    (ExecutionError("TOOL_TIMEOUT", "fixture timeout", "timeout", effect="none"), "unavailable"),
    (ExecutionError("TOOL_FORBIDDEN", "fixture authorization", "auth", effect="none"), None),
    (ExecutionError("TOOL_TIMEOUT", "fixture uncertain", "timeout", effect="unknown"), None),
])
async def test_read_tool_result_status_preserves_data_and_fences_errors(error, status):
    tool = {"ref": "reader", "name": "Reader", "adapter": "function", "sideEffect": "read"}
    runner = execution(tools=[tool])
    node = {
        "id": "read", "type": "core.tool", "typeVersion": 2, "label": "Read",
        "inputs": {}, "writes": {}, "config": {"toolRef": "reader", "authoring": {"collectStatus": True}},
    }

    async def compute(*_args):
        if error is not None:
            raise error
        return {"output": {"result": {"value": 7}}, "outlet": "next", "usage": None}

    runner._process_node = compute
    if status is None:
        with pytest.raises(ExecutionError, match=str(error)):
            await runner.execute(node, {"value": 0})
    else:
        await runner.execute(node, {"value": 0})
        assert runner.storage.completed[0][3] == {
            "result": {"value": 7} if status == "ok" else {},
            "status": status,
        }
