import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020";
import type { JsonSchema, JsonValue } from "../domain/v2/types";

const options = { strict: false, addUsedSchema: false };
const draft07 = new Ajv(options);
const draft2020 = new Ajv2020(options);
const schema2020 = "https://json-schema.org/draft/2020-12/schema";

export function validateBrowserToolInput(schema: JsonSchema, input: Record<string, JsonValue>) {
  const dialect = typeof schema.$schema === "string" ? schema.$schema.replace(/#$/, "") : undefined;
  try {
    return (dialect === schema2020 ? draft2020 : draft07).validate(schema, input);
  } catch {
    throw new Error("工具的参数 Schema 无效，或当前浏览器不支持该版本。");
  }
}
