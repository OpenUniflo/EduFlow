"""Admission and instance validation for externally supplied MCP tool contracts."""
import json
from functools import lru_cache
from urllib.parse import quote

import jsonschema_rs

from .contracts import KEYWORDS, ExecutionError, canonical, check_json, pointer, validate_value

MCP_KEYWORDS = KEYWORDS | {"pattern", "format", "oneOf", "not", "propertyNames", "multipleOf"}
DIALECTS = {"http://json-schema.org/draft-07/schema#", "https://json-schema.org/draft/2020-12/schema"}
RESOURCE = "urn:eduflow:mcp-tool-schema"


def unsupported():
    return ExecutionError("UNSUPPORTED_SCHEMA", "Unsupported or oversized MCP tool schema")


def admit(root):
    # Bound both the physical document and its expanded local reference graph.
    remaining = 4096

    def visit(node, depth, refs):
        nonlocal remaining
        remaining -= 1
        if depth > 32 or remaining < 0:
            raise unsupported()
        if isinstance(node, bool):
            return
        if not isinstance(node, dict) or any(k not in MCP_KEYWORDS and not k.startswith("x-") for k in node):
            raise unsupported()
        if "$schema" in node and (depth or node["$schema"] not in DIALECTS):
            raise unsupported()
        if "$ref" in node:
            ref = node["$ref"]
            if not isinstance(ref, str) or not ref.startswith(("#/$defs/", "#/properties/")) or ref.count("/") != 2 or ref in refs:
                raise unsupported()
            visit(pointer(root, ref[1:]), depth + 1, refs | {ref})
        for key in ("properties", "$defs"):
            for child in node.get(key, {}).values():
                visit(child, depth + 1, refs)
        for key in ("anyOf", "oneOf"):
            for child in node.get(key, []):
                visit(child, depth + 1, refs)
        for key in ("items", "additionalProperties", "propertyNames", "not"):
            if key in node:
                visit(node[key], depth + 1, refs)

    visit(root, 0, set())


@lru_cache(maxsize=128)
def compiled(raw, field=None):
    try:
        root = json.loads(raw)
        admit(root)
        options = dict(offline=True, validate_formats=False,
                       pattern_options=jsonschema_rs.RegexOptions(size_limit=1_048_576, dfa_size_limit=262_144))
        if field is None:
            return jsonschema_rs.validator_for(root, **options)
        # Keep the full source document in scope for nested property references.
        token = quote(field.replace("~", "~0").replace("/", "~1"), safe="")
        registry = jsonschema_rs.Registry([(RESOURCE, root)])
        return jsonschema_rs.validator_for({"$ref": RESOURCE + "#/properties/" + token}, registry=registry, **options)
    except Exception:
        raise unsupported() from None


def mcp_validator(schema, field=None):
    raw = canonical(schema)
    if len(raw) > 131072:
        raise unsupported()
    return compiled(raw, field)


def validate_tool_value(tool, schema_key, value, code, field=None):
    schema = tool[schema_key]
    if tool.get("adapter") != "mcp":
        return validate_value(schema if field is None else schema["properties"][field], value, code)
    check_json(value)
    validator = mcp_validator(schema, field)
    error = next(iter(validator.iter_errors(value)), None)
    if error is not None:
        path = "".join("/" + str(part).replace("~", "~0").replace("/", "~1") for part in error.instance_path)
        raise ExecutionError(code, "MCP data does not match the tool contract", pointer=path)
