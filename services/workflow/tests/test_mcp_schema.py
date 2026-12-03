import pytest

from eduflow_workflow.contracts import ExecutionError, schema_check
from eduflow_workflow.mcp_schema import mcp_validator, validate_tool_value


def test_mcp_contract_validates_whole_call_and_individual_bindings():
    schema = {
        "type": "object",
        "$defs": {"code": {"type": "string", "pattern": "^[A-Z]{2}$"}},
        "properties": {"a/b": {"$ref": "#/$defs/code"}},
        "not": {"required": ["error"]},
        "propertyNames": {"type": "string"},
    }
    tool = {"adapter": "mcp", "inputSchema": schema}
    validate_tool_value(tool, "inputSchema", {"a/b": "CN"}, "INVALID_TOOL_ARGUMENTS")
    validate_tool_value(tool, "inputSchema", "CN", "INVALID_NODE_INPUT", "a/b")
    for value, field in [({"error": 1}, None), ("CNY", "a/b")]:
        with pytest.raises(ExecutionError) as rejected:
            validate_tool_value(tool, "inputSchema", value, "INVALID_NODE_INPUT", field)
        assert rejected.value.code == "INVALID_NODE_INPUT"
    with pytest.raises(ExecutionError):
        schema_check(schema)


@pytest.mark.parametrize("schema", [
    {"not": {"$ref": "https://example.invalid/schema"}},
    {"propertyNames": {"$ref": "file:///schema"}},
    {"$defs": {"link": {"$ref": "#/$defs/link"}}},
    {"$schema": "https://example.invalid/dialect"},
    {"pattern": "(?=x)"},
])
def test_mcp_contract_refuses_unsupported_schemas(schema):
    with pytest.raises(ExecutionError) as rejected:
        mcp_validator(schema)
    assert rejected.value.code == "UNSUPPORTED_SCHEMA"
