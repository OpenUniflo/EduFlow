import {
  readAccountData,
  updateAccountData,
} from "@/shared/browser/accountStore";
import type {
  BrowserToolConnection as Connection,
  BrowserToolDraft as Draft,
} from "./browserToolTypes";
import type { WorkflowDefinitionV2 } from "../domain/v2/types";
import { workflowResourceReferences } from "../domain/v2/resourceReferences";
import { hoppscotchStatus } from "./browserWorkflowTransport";

type Check = {
  signature: string;
  tested: string[];
  at: number;
  failed?: boolean;
  denied?: string[];
};
const records = new Map<string, Check>();
const category = "mcp-verification-v1";
const version = (c: Connection) => c.id + "@" + c.version;
const key = (account: string, c: Connection) =>
  JSON.stringify([account, version(c)]);
export function mcpIdentity(c: Draft) {
  return JSON.stringify([
    new URL(c.url).href,
    c.transport,
    c.auth,
    c.headerName,
    c.clientId,
    c.scopes,
  ]);
}
function signature(c: Connection) {
  return JSON.stringify([
    mcpIdentity(c),
    c.tools.map((t) => t.contractDigest).sort(),
  ]);
}
export function clearMcpChecks(account?: string) {
  for (const id of records.keys())
    if (!account || JSON.parse(id)[0] === account) records.delete(id);
}
export async function loadMcpChecks(
  account: string,
  connections: Connection[],
) {
  const local = connections.filter(
    (c) => c.kind === "mcp" && c.auth === "none" && !c.requiresLocalUrl,
  );
  if (!local.length) return;
  const known = await readAccountData<Record<string, Check>>(account, category);
  for (const c of local) {
    const check = known?.[version(c)];
    if (check && check.signature === signature(c))
      records.set(key(account, c), check);
    else records.delete(key(account, c));
  }
}
export async function rememberMcp(
  account: string,
  c: Connection,
  operation: string,
  mode: "verified" | "failed" | "denied" | "used",
) {
  if (c.kind !== "mcp") return;
  const id = key(account, c);
  const before = records.get(id);
  const base = mode === "verified" || mode === "failed" ? undefined : before;
  const tested = new Set(base?.tested);
  const denied = new Set(base?.denied);
  if (mode === "denied") {
    denied.add(operation);
  } else if (mode !== "failed") {
    tested.add(operation);
    denied.delete(operation);
  }
  const next: Check = {
    signature: signature(c),
    tested: [...tested],
    denied: [...denied],
    at: Date.now(),
    failed: mode === "failed",
  };
  if (
    mode === "used" &&
    (!base || base.failed || base.signature !== signature(c))
  )
    return;
  records.set(id, next);
  if (c.auth === "none" && !c.requiresLocalUrl) {
    await updateAccountData<Record<string, Check>>(
      account,
      category,
      (old) => ({ ...old, [version(c)]: next }),
    );
  }
}
export function mcpStatus(account: string, c: Connection) {
  const record = records.get(key(account, c));
  const valid = record?.signature === signature(c) ? record : undefined;
  const missing =
    c.transport === "hoppscotch" &&
    (typeof window === "undefined" || hoppscotchStatus() !== "ready");
  const state =
    valid?.failed || missing
      ? "不可用"
      : valid?.tested.length
        ? "可用"
        : "待配置";
  return { state, tested: valid?.tested ?? [], denied: valid?.denied ?? [] };
}
export function projectMcp(account: string, c: Connection): Connection {
  if (c.kind !== "mcp") return c;
  const status = mcpStatus(account, c);
  return {
    ...c,
    tools: c.tools.map((t) => ({
      ...t,
      available:
        status.state === "可用" &&
        !status.denied.includes(
          t.ref.slice(("browser:" + c.id + ":" + c.version + ":").length),
        ),
    })),
  };
}
export function checkMcpBindings(
  definitions: WorkflowDefinitionV2[],
  connections: Connection[],
) {
  const used = new Set(
    definitions.flatMap((d) =>
      workflowResourceReferences(d)
        .filter((r) => r.kind === "api")
        .map((r) => r.ref),
    ),
  );
  for (const c of connections)
    if (
      c.kind === "mcp" &&
      c.tools.some((t) => used.has(t.ref) && !t.available)
    ) {
      throw Error(
        "请先在资源中心验证或重新认证 MCP 连接「" + c.title + "」，再运行。",
      );
    }
}
