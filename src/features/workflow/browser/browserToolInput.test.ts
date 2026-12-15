import { describe, expect, it } from "vitest";
import { validateBrowserToolInput } from "./browserToolInput";
import type { JsonSchema } from "../domain/v2/types";

describe("browser tool input validation", () => {
  it("honors JSON Schema 2020-12 constraints and local references", () => {
    const schema: JsonSchema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $defs: { coordinates: { type: "array", minItems: 2, prefixItems: [{ type: "number" }, { type: "number" }], items: false } },
      type: "object", required: ["coords"],
      properties: { coords: { $ref: "#/$defs/coordinates" } }, unevaluatedProperties: false,
    };
    expect(validateBrowserToolInput(schema, { coords: [35, 139] })).toBe(true);
    expect(validateBrowserToolInput(schema, { coords: ["35", 139] })).toBe(false);
    expect(validateBrowserToolInput(schema, { coords: [35, 139, 0] })).toBe(false);
    expect(validateBrowserToolInput(schema, { coords: [35, 139], extra: true })).toBe(false);
  });

  it("preserves draft-07 and the default dialect for existing tools", () => {
    const tuple: JsonSchema = { type: "object", properties: { values: { type: "array", items: [{ type: "integer" }], additionalItems: false } } };
    expect(validateBrowserToolInput(tuple, { values: [1] })).toBe(true);
    expect(validateBrowserToolInput({ ...tuple, $schema: "http://json-schema.org/draft-07/schema#" }, { values: [1, 2] })).toBe(false);
  });

  it("fails closed for an unresolved schema reference", () => {
    expect(() => validateBrowserToolInput({ $ref: "https://example.invalid/schema" }, {})).toThrow("参数 Schema 无效");
  });
});
