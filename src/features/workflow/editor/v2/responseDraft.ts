import type { JsonSchema, JsonValue } from "../../domain/v2/types";

type JsonObject = Record<string, JsonValue>;

const draftPrefix = "eduflow.workflow.response.1:";
const lifetimeMs = 60 * 60 * 1000;
const maxDraftLength = 32_768;
const sensitiveName = /password|secret|credential|token|api[_-]?key|authorization|密码|密钥|凭证/i;

function persistableValue(value: JsonValue, schema: JsonSchema, depth = 0): JsonValue | undefined {
  if (depth > 12 || schema.writeOnly === true || schema["x-sensitive"] === true || schema.format === "password") return undefined;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const items = schema.items;
    if (!items || typeof items !== "object" || Array.isArray(items)) return undefined;
    const filtered = value.map(item => persistableValue(item, items, depth + 1));
    return filtered.every(item => item !== undefined) ? filtered as JsonValue[] : undefined;
  }
  const properties = schema.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return undefined;
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
    if (sensitiveName.test(key)) return [];
    const property = Object.prototype.hasOwnProperty.call(properties, key) ? properties[key] : undefined;
    if (!property || typeof property !== "object" || Array.isArray(property)) return [];
    const saved = persistableValue(entry, property, depth + 1);
    return saved === undefined ? [] : [[key, saved]];
  }));
}

export function responseDraftStorageKey(owner: string, workflow: string, run: string, thread: string, interrupt: string): string {
  return draftPrefix + JSON.stringify([owner, workflow, run, thread, interrupt]);
}

export function readResponseDraft(key: string, schema: JsonSchema): JsonObject | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > maxDraftLength) return undefined;
    const { expires, value } = JSON.parse(raw) as { expires: number; value: JsonValue };
    if (!Number.isFinite(expires) || expires <= Date.now()) { sessionStorage.removeItem(key); return undefined; }
    const allowed = persistableValue(value, schema);
    return allowed && typeof allowed === "object" && !Array.isArray(allowed) ? allowed : undefined;
  } catch { return undefined; }
}

export function removeResponseDraft(key: string): void {
  try { sessionStorage.removeItem(key); } catch { /* in-memory draft remains available */ }
}

export function clearSavedResponseDrafts(): void {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(draftPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* storage can be disabled in the browser */ }
}

export function writeResponseDraft(key: string, schema: JsonSchema, value: JsonObject, deadline?: string): void {
  try {
    const expires = Math.min(Date.now() + lifetimeMs, deadline ? Date.parse(deadline) : Infinity);
    const allowed = persistableValue(value, schema);
    if (!allowed || !Object.keys(allowed).length || expires <= Date.now()) { removeResponseDraft(key); return; }
    const entry = JSON.stringify({ expires, value: allowed });
    if (entry.length <= maxDraftLength) sessionStorage.setItem(key, entry); else removeResponseDraft(key);
  } catch { /* in-memory draft remains available */ }
}

/**
 * A required plain text response field is a property that must exist but may be
 * empty. Only human-response drafts receive the explicit empty string; run
 * input, State and historical values must not be rewritten by this policy.
 */
export function isPlainRequiredTextSchema(schema: JsonSchema | boolean | undefined): schema is JsonSchema {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return false;
  if (schema.type !== "string" || Array.isArray(schema.type)) return false;
  if (schema.enum !== undefined || schema.const !== undefined) return false;
  return true;
}

export function initializeResponseDraft(schema: JsonSchema, value: JsonObject): JsonObject {
  return initializeObject(schema, value).value;
}

function initializeObject(schema: JsonSchema, value: JsonObject): { value: JsonObject; changed: boolean } {
  if (schema.type !== "object" || !schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) {
    return { value, changed: false };
  }
  const properties = schema.properties as Record<string, JsonValue>;
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : []);
  let changed = false;
  const next: JsonObject = { ...value };
  for (const [name, raw] of Object.entries(properties)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const property = raw as JsonSchema;
    const current = next[name];
    if (required.has(name) && isPlainRequiredTextSchema(property)) {
      // A missing required text property becomes an explicit empty string.
      // Existing null, false, 0, [] and strings are preserved as user values.
      if (current === undefined) { next[name] = ""; changed = true; }
      continue;
    }
    if (current && typeof current === "object" && !Array.isArray(current)) {
      const nested = initializeObject(property, current as JsonObject);
      if (nested.changed) { next[name] = nested.value; changed = true; }
    }
  }
  return changed ? { value: next, changed: true } : { value, changed: false };
}
