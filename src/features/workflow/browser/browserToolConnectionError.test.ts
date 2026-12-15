import { describe, expect, it } from "vitest";
import { assertBrowserToolAccess } from "./browserToolConnectionError";
import { browserToolEndpoint } from "./browserWorkflowTransport";

describe("browser tool connection diagnostics", () => {
  it("separates an origin rejection from a permissions rejection", async () => {
    await expect(assertBrowserToolAccess(new Response('{"error":"Invalid origin. DNS rebinding protection."}', { status: 403 })))
      .rejects.toMatchObject({ kind: "origin", status: 403 });
    await expect(assertBrowserToolAccess(new Response("Missing permission", { status: 403 })))
      .rejects.toMatchObject({ kind: "forbidden", status: 403 });
  });

  it("recognizes an advertised MCP OAuth challenge without assuming all Bearer challenges require login", async () => {
    const reply = (challenge: string) => new Response("", { status: 401, headers: { "WWW-Authenticate": challenge } });
    await expect(assertBrowserToolAccess(reply('Bearer resource_metadata="https://provider.example/.well-known/oauth-protected-resource"')))
      .rejects.toMatchObject({ kind: "unauthorized", status: 401, requiresOAuth: true });
    await expect(assertBrowserToolAccess(reply('Bearer realm="example"')))
      .rejects.toMatchObject({ kind: "unauthorized", status: 401, requiresOAuth: false });
  });

  it("leaves successful HTTP responses readable", async () => {
    const response = new Response("available");
    await assertBrowserToolAccess(response);
    await expect(response.text()).resolves.toBe("available");
  });

  it("preserves HTTPS requirements and recognizes unsupported connection formats", () => {
    expect(() => browserToolEndpoint("http://public.example/mcp")).toThrow("公网接口需要使用 HTTPS");
    expect(() => browserToolEndpoint("npx example-mcp")).toThrow("此服务需要本机运行组件");
    expect(() => browserToolEndpoint('{"transport":"stdio"}')).toThrow("此服务需要本机运行组件");
    expect(() => browserToolEndpoint("postgresql://db.example:5432/data")).toThrow("当前网页不支持此协议");
    expect(browserToolEndpoint("http://localhost:4040/mcp").url.hostname).toBe("localhost");
  });
});
