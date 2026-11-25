"""Admission rules for newly saved and executed workflow definitions."""
import os

from .contracts import ExecutionError


FAILURE_OUTLET_TYPES = frozenset(("core.llm", "core.tool", "core.tool_dispatch", "core.transform", "core.function"))
RECOVERABLE_CATEGORIES = frozenset(("rate_limit", "provider", "tool", "code", "timeout"))


def has_failure_outlet(node):
    return node["config"].get("authoring", {}).get("failureOutlet") is True


def responsibility_issues(definition, references=None, path=(), visited=None):
    if isinstance(references, dict):
        from .references import ReferenceSet
        references = ReferenceSet.from_snapshot(references)
    seen = set() if visited is None else visited
    issues = []
    nodes = definition.get("nodes")
    for node in nodes if isinstance(nodes, list) else ():
        if not isinstance(node, dict) or not isinstance(node.get("config"), dict) or not isinstance(node.get("id"), str):
            continue
        config = node["config"]
        settings = config.get("authoring", {})
        features = {
            "agent": "将模型、工具、数据处理和记忆迁到各自的节点。",
        } if "agent" in config else {}
        if isinstance(settings, dict):
            if "interrupt" in settings and node.get("type") != "core.confirm":
                features["authoring/interrupt"] = "将等待回应迁到独立的人工确认节点。"
            if "command" in settings:
                features["authoring/command"] = "使用数据映射和显式条件路由。"
            if "errorHandler" in settings:
                features["authoring/errorHandler"] = "使用失败出口连接独立的处理节点。"
        for field, message in features.items():
            escaped = node["id"].replace("~", "~0").replace("/", "~1")
            issues.append({"code": "COMPOSITE_NODE_CONFIGURATION", "severity": "error",
                           "graphPath": list(path), "nodeId": node["id"],
                           "pointer": f"/nodes/{escaped}/config/{field}", "message": message})
        if node.get("type") != "core.subgraph":
            continue
        child = config.get("graph")
        if "graph" in config:
            escaped = node["id"].replace("~", "~0").replace("/", "~1")
            issues.append({"code": "EMBEDDED_SUBGRAPH_UNSUPPORTED", "severity": "error",
                           "graphPath": list(path), "nodeId": node["id"],
                           "pointer": f"/nodes/{escaped}/config/graph",
                           "message": "请将子图保存为独立工作流，并在调用节点选择它的固定版本。"})
        if isinstance(child, dict):
            issues.extend(responsibility_issues(child, references, (*path, node["id"]), seen))
        elif references is not None and config.get("workflowRef"):
            from .references import reference_config
            reference = reference_config(node)
            key = (reference["workflowId"], reference["revision"], reference["environmentRef"])
            if key not in seen:
                seen.add(key)
                child = references.target_for(reference)["definition"]
                issues.extend(responsibility_issues(child, references, (*path, node["id"]), seen))
    return issues


def enforce_responsibilities(definition, references=None):
    issues = responsibility_issues(definition, references)
    blocking = [item for item in issues if item["code"] == "EMBEDDED_SUBGRAPH_UNSUPPORTED"
                or os.environ.get("WORKFLOW_REPORT_COMPOSITE_ONLY") != "1"]
    if blocking:
        issue = blocking[0]
        error = ExecutionError(issue["code"], issue["message"], "validation", effect="none", pointer=issue["pointer"])
        error.graph_path = issue["graphPath"]
        error.node_id = issue["nodeId"]
        raise error
    return issues
