import { createServer } from "node:http";
import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import {rememberMcp} from "./mcpVerification";
import { runBrowserTool } from "./browserTools";
import type { BrowserToolConnection } from "./browserToolTypes";
import { runBrowserScript } from "./browserScript";
import { scriptArguments } from "./fileArguments";
import {
  MiB,
  caseSchema,
  sameCaseInput,
  studentValue,
  studentSlot,
  fileSchema,
} from "../domain/v2/files";
import { validateSchemaValue } from "../domain/v2/validation";

const store = vi.hoisted(() => ({
  connections: [] as BrowserToolConnection[],
  proofs:{},
}));
vi.mock("@/shared/browser/accountStore", () => ({
  readAccountData: async (_: string, collection: string) => {
    if (collection === "workflow-connections") return store.connections;
    return collection === "mcp-verification-v1" ? store.proofs : {};
  },
  updateAccountData: async (_: string, collection: string, change: (old: object) => object) => {
    if (collection === "mcp-verification-v1") store.proofs = change(store.proofs);
  },
}));
vi.mock("./workflowFiles", () => ({
  pinFiles: vi.fn(),
  fileUrl: async () => "data:text/plain;base64,QUJD",
}));
const signal = new AbortController().signal;
const f = {
  kind: "workflow-file",
  name: "file.txt",
  mime: "text/plain",
  id: "example",
  size: 3,
  sha256: "1".repeat(64),
};
afterEach(() => {
  vi.unstubAllGlobals();
  store.connections = [];
});
it("keeps immutable values and validates typed student input including false and zero", () => {
  const input = {
    fixed: "fixed",
    note: studentValue,
    attachment: studentSlot,
    flag: studentValue,
    value: studentValue,
  };
  const schema = {
    type: "object",
    properties: {
      fixed: { type: "string" },
      note: { type: "string" },
      attachment: fileSchema(),
      flag: { type: "boolean" },
      value: { type: "integer" },
    },
  };
  expect(validateSchemaValue(caseSchema(schema, input), input).valid).toBe(
    true,
  );
  const equal = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const run = {
    fixed: "fixed",
    note: "student",
    attachment: f,
    flag: false,
    value: 0,
  };
  expect(sameCaseInput(input, run, equal)).toBe(true);
  expect(sameCaseInput(input, { ...run, note: "" }, equal)).toBe(false);
  expect(sameCaseInput(input, { ...run, fixed: "other" }, equal)).toBe(false);
  expect(sameCaseInput(input, { ...run, value: " " }, equal)).toBe(false);
  expect(validateSchemaValue(schema, { ...run, flag: "true" }).valid).toBe(
    false,
  );
});
it("injects UTF-8 and typed bytes into QuickJS only for a run", async () => {
  const args = await scriptArguments(
    { a: { file: f, mode: "text" }, b: { file: f, mode: "binary" } },
    signal,
  );
  const raw = { a: f, b: f };
  expect(
    await runBrowserScript(
      "function process({a,b}){return {a,first:b[0],bytes:b instanceof Uint8Array}}",
      raw,
      { state: {}, environment: {} },
      signal,
      args,
    ),
  ).toEqual({ a: "ABC", first: 65, bytes: true });
  expect(raw.a).toEqual(f);
  await expect(
    scriptArguments(
      { a: { file: { ...f, size: MiB + 1 }, mode: "text" } },
      signal,
    ),
  ).rejects.toThrow("1 MiB");
});
it("sends confirmed MCP and HTTP content through real loopback transports", async () => {
  const packets: string[] = [];
  const server = createServer(async (req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/upload") {
      packets.push(raw);
      res.end('{"ok":true}');
      return;
    }
    const msg = JSON.parse(raw);
    if (msg.id == null) {
      res.writeHead(202);
      res.end();
      return;
    }
    if (msg.method === "tools/call")
      packets.push(JSON.stringify(msg.params.arguments));
    const result =
      msg.method === "initialize"
        ? {
            protocolVersion: msg.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "test", version: "1" },
          }
        : { content: [{ type: "text", text: "ok" }] };
    res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("port");
    const confirm = vi.fn(() => true);
    vi.stubGlobal("window", { confirm });
    for (const mode of ["text", "base64", "upload"]) {
      const kind = mode === "upload" ? "http" : "mcp";
      const ref = "browser:x:1:read",
        digest = "test";
      store.connections = [
        {
          id: "x",
          version: 1,
          title: "test",
          url:
            "http://127.0.0.1:" +
            address.port +
            "/" +
            kind.replace("http", "upload"),
          kind,
          method: "POST",
          auth: "none",
          transport: "direct",
          tools: [
            {
              ref,
              name: "read",
              contractDigest: digest,
              inputSchema: {
                type: "object",
                properties: { file: { type: "string" } },
              },
            },
          ],
        },
      ];
      const run = () =>
        runBrowserTool(
          "student",
          { ref, digest, input: { file: f }, fileModes: { file: mode } },
          signal,
        );
      if(kind==="mcp"){
        store.proofs={};
        await expect(run()).rejects.toThrow("验证");
        await rememberMcp("student", store.connections[0],"read","verified");
      }
      await run();
      expect(packets.slice(-1)[0]).toContain(
        mode === "base64" ? "QUJD" : "ABC",
      );
      if (mode === "upload")
        expect(packets.slice(-1)[0]).toContain('filename="file.txt"');
      confirm.mockReturnValueOnce(false);
      await expect(run()).rejects.toThrow("已取消");
    }
    expect(packets.length).toBe(3);
    expect(confirm).toHaveBeenCalledTimes(6);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
