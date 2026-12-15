import {isRef} from "../domain/v2/files";
import type { JsonValue, WorkflowRunV2 } from "../domain/v2/types";

const privateKey = /(?:^headers$|^authorization$|^cookie$|api[_-]?key$|token$|password$|secret$|credential$|connection[_-]?string$|^__proto__$|^prototype$|^constructor$)/i;
const privateValue = /\[REDACTED\]|\*{3,}|(?:^|\s)Bearer\s+\S+|\bsk-[a-z0-9_-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:api[_ -]?key|password|secret|(?:access|refresh)[_ -]?token)\s*["']?\s*[:=]\s*\S+/i;
// "basic options" in a document is prose. A Basic credential encodes user:password.
function basicAuth(text:string) {
  if(/(?:authorization\s*[:=]\s*["']?|^\s*)Basic\s+\S+/im.test(text))return true;
  for(const match of text.matchAll(/\bBasic[ \t]+([a-z0-9+/]+={0,2})/gi)){
    try{if(atob(match[1]).includes(":"))return true}catch{/* Plain words need not be base64. */}
  }
  return false;
}
const escapePointer = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");
const secretIn = (text: string, secrets: readonly string[]) => secrets.some(secret => secret && text.includes(secret));

export function containsBrowserRunSecret(value: JsonValue, secrets: readonly string[] = []): boolean {
  if (typeof value === "string") return privateValue.test(value) || basicAuth(value) || secretIn(value, secrets);
  if (Array.isArray(value)) return value.some(item => containsBrowserRunSecret(item, secrets));
  return value !== null && typeof value === "object" && Object.entries(value).some(
    ([key, item]) => privateKey.test(key) || secretIn(key, secrets) || containsBrowserRunSecret(item, secrets),
  );
}

export function browserRunInput(input: JsonValue | undefined, secrets: readonly string[] = []): NonNullable<WorkflowRunV2["inputReuse"]> {
  if (input === undefined) return { available: false, reason: "本机历史记录缺少启动输入。" };
  const fields: { pointer: string; value: JsonValue }[] = [];
  const removedFields: { pointer: string; reason: string }[] = [];
  function visit(value: JsonValue, pointer: string) {
    if (!isRef(value) && value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length) {
      if (Object.keys(value).some(key => secretIn(key, secrets))) {
        removedFields.push({ pointer, reason: "sensitive" });
        return;
      }
      for (const [key, item] of Object.entries(value)) {
        const path = pointer + "/" + escapePointer(key);
        if (privateKey.test(key)) removedFields.push({ pointer: path, reason: "sensitive" });
        else visit(item, path);
      }
      return;
    }
    if (containsBrowserRunSecret(value, secrets)) removedFields.push({ pointer, reason: "redacted" });
    else fields.push({ pointer, value });
  }
  visit(input, "");
  return { available: true, complete: removedFields.length === 0, fields, removedFields };
}
