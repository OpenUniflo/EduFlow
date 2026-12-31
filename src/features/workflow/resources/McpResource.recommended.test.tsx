// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpMarketItem } from "../domain/v2/types";

const api = vi.hoisted(() => ({
  mcpMarket: vi.fn(),
  supplementMcpMarket: vi.fn(),
  extension: vi.fn(),
  testExtension: vi.fn(),
}));

vi.mock("../application/v2/useWorkflowV2Controller", () => ({ workflowApiV2: api }));

import { McpResource } from "./McpResource";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const dialogProto = window.HTMLDialogElement?.prototype;
if (dialogProto) {
  dialogProto.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  dialogProto.close = function close(this: HTMLDialogElement) { this.removeAttribute("open"); };
}

const emptyMarket = {
  items: [], page: 1, limit: 120, total: 0, hasMore: false, categories: [], recommendedTotal: 0, recommendedIds: [],
  sync: { status: "ok", cursor: null, hasMore: false, pageCount: 1, serverCount: 0, fullSyncCompleted: true, lastSuccessAt: null, lastAttemptAt: null, error: null },
  canAdmin: false,
};

const baseItem: McpMarketItem = {
  id: "fixture-admin",
  source: "admin",
  sourceId: "fixture",
  name: "fixture.example",
  title: "Synthetic Fixture",
  description: "Obviously synthetic test fixture.",
  version: "1",
  url: "https://fixture.example/mcp",
  transport: "streamable-http",
  authHint: "none",
  headerHints: [],
  category: "data",
  categoryLabel: "数据服务",
  featured: true,
  suggestedRef: "synthetic_fixture",
  recommended: true,
  connectMode: "config",
  oauthScopes: [],
};

function item(overrides: Partial<McpMarketItem>): McpMarketItem {
  return { ...baseItem, ...overrides };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  api.mcpMarket.mockReset().mockResolvedValue(emptyMarket);
  api.supplementMcpMarket.mockReset().mockResolvedValue({});
  api.extension.mockReset().mockResolvedValue({ ok: true });
  api.testExtension.mockReset().mockResolvedValue({ ok: true, discoveredToolNames: [] });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(<McpResource environmentRef="local" connections={[]} tools={[]} />);
  });
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
}

function card(url: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`.wf-mcp-card[data-mcp-url="${url}"]`);
  if (!found) throw new Error(`missing recommendation card: ${url}`);
  return found;
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function setSelect(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
  act(() => {
    setter?.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("moves focus and selection within the tablist without forwarding navigation to the canvas", async () => {
  await render();
  const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const outside = vi.fn();
  // The canvas listens outside React's delegated event root.
  window.addEventListener("keydown", outside);
  try {
    tabs[0].focus();
    for (const [key, index] of [["ArrowLeft", 2], ["Home", 0], ["ArrowRight", 1], ["End", 2]] as const) {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(tabs[index]);
      expect(tabs.filter(tab => tab.tabIndex === 0)).toEqual([tabs[index]]);
      expect(tabs[index].getAttribute("aria-selected")).toBe("true");
    }
  } finally {
    window.removeEventListener("keydown", outside);
  }
  expect(outside).not.toHaveBeenCalled();
  expect(api.extension).not.toHaveBeenCalled();
});

describe("McpResource recommendations from the catalog API", () => {
  it("renders recommendations in the category grid after search, dedupes URLs, and preserves connection actions", async () => {
    const quick = item({ id: "quick-1", title: "Synthetic Quick", url: "https://quick.example/mcp", connectMode: "quick" });
    const login = item({
      id: "login-1", title: "Synthetic Login", url: "https://login.example/mcp", authHint: "oauth",
      connectMode: "login", oauthScopes: ["fixture:read"],
    });
    const pinned = item({ id: "pinned-1", title: "Synthetic Pinned", url: "https://pinned.example/mcp" });
    const duplicate = item({
      id: "registry-duplicate", source: "registry", sourceId: "io.example/quick", title: "Registry Duplicate",
      url: "https://quick.example/mcp/", featured: false, recommended: false, connectMode: "config",
    });
    const normal = item({
      id: "normal-1", source: "registry", sourceId: "io.example/normal", title: "Synthetic Normal",
      url: "https://normal.example/mcp", featured: false, recommended: false,
    });
    api.mcpMarket.mockResolvedValue({
      ...emptyMarket, items: [quick, login, pinned, duplicate, normal], total: 5,
      recommendedTotal: 3, recommendedIds: [quick.id, login.id, pinned.id], canAdmin: false,
    });

    await render();

    expect(container.querySelectorAll('section[aria-label="推荐服务"] [data-mcp-url="https://quick.example/mcp"]')).toHaveLength(1);
    expect(container.querySelectorAll('section[aria-label="推荐服务"] [data-mcp-url="https://login.example/mcp"]')).toHaveLength(1);
    expect(container.querySelectorAll('section[aria-label="推荐服务"] [data-mcp-url="https://pinned.example/mcp"]')).toHaveLength(1);
    expect(container.textContent).not.toContain("Registry Duplicate");
    expect(container.querySelectorAll('[data-mcp-url="https://normal.example/mcp"]')).toHaveLength(1);

    const search = container.querySelector('input[aria-label="搜索 MCP 市场"]');
    const quickCard = card("https://quick.example/mcp");
    const loginCard = card("https://login.example/mcp");
    const pinnedCard = card("https://pinned.example/mcp");
    expect(container.querySelector('section[aria-label="推荐服务"]')?.textContent).toContain("3 个服务");
    expect(container.textContent).not.toContain("目录置顶");
    expect(search!.compareDocumentPosition(quickCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const ordinarySection = card("https://normal.example/mcp").closest("section");
    expect(ordinarySection?.querySelector('[data-mcp-url="https://quick.example/mcp"]')).toBeTruthy();
    expect(quickCard.closest("section")?.getAttribute("aria-label")).toBe("推荐服务");
    for (const row of [quickCard, loginCard, pinnedCard]) expect(row.textContent).toContain("推荐");
    expect(quickCard.querySelector(".wf-mcp-card-actions .primary")?.textContent).toBe("一键连接");
    expect(loginCard.querySelector(".wf-mcp-card-actions .primary")?.textContent).toBe("登录授权");
  });

  it("opens the full recommended filter from its nine-card preview and preserves search", async () => {
    const picks = Array.from({ length: 15 }, (_, i) => item({ id: `pick-${i}`, url: `https://fixture.example/${i}` }));
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: picks, total: 15, recommendedTotal: 15 });
    await render();
    const preview = container.querySelector('section[aria-label="推荐服务"]')!;
    expect(preview.querySelectorAll(".wf-mcp-card")).toHaveLength(9);
    await act(async () => { preview.querySelector("button")!.click(); });
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 5)); });
    expect(api.mcpMarket).toHaveBeenLastCalledWith(expect.objectContaining({ category: "recommended", page: 1 }));
    expect(container.querySelectorAll(".wf-mcp-card")).toHaveLength(15);
    setInput(container.querySelector('input[aria-label="搜索 MCP 市场"]')!, "fixture");
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 300)); });
    expect(api.mcpMarket).toHaveBeenLastCalledWith(expect.objectContaining({ q: "fixture", category: "recommended" }));
  });

  it("quick-connects a guest row without opening a form and grants no tools", async () => {
    const quick = item({ id: "quick-1", title: "Synthetic Quick", url: "https://quick.example/mcp", suggestedRef: "synthetic_quick", connectMode: "quick" });
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: [quick], total: 1, recommendedIds: [quick.id] });
    await render();

    const primary = card("https://quick.example/mcp").querySelector<HTMLButtonElement>(".wf-mcp-card-actions .primary")!;
    expect(primary.textContent).toBe("一键连接");
    await act(async () => { primary.click(); });

    expect(api.extension).toHaveBeenCalledWith("local", {
      action: "publish",
      kind: "connection",
      ref: "synthetic_quick",
      version: 1,
      content: {
        type: "mcp-http",
        name: "Synthetic Quick",
        url: "https://quick.example/mcp",
        transport: "streamable-http",
        authType: "none",
        allowedToolNames: [],
        serverTitle: "Synthetic Quick",
      },
    });
    expect(container.querySelector("dialog.wf-mcp-modal")).toBeNull();
    expect(container.textContent).toContain("未自动授予任何工具");
  });

  it("opens a catalog login entry with its configured scopes even if a fixture has the same suggested reference", async () => {
    const login = item({
      id: "login-1", title: "Synthetic Login", name: "login.example", url: "https://login.example/mcp",
      authHint: "oauth", connectMode: "login", oauthScopes: ["fixture:read"],
    });
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: [login], total: 1, recommendedIds: [login.id] });
    await act(async () => {
      root.render(<McpResource environmentRef="local" connections={[{
        connectionKey: `p4:o:${login.suggestedRef}:1`, ref: login.suggestedRef, version: 1,
        disabled: false, hasCredential: false,
        content: { type: "mcp-http", url: "http://127.0.0.1:18087/mcp", allowedToolNames: [] },
      }]} tools={[]} />);
    });
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });

    const primary = card("https://login.example/mcp").querySelector<HTMLButtonElement>(".wf-mcp-card-actions .primary")!;
    expect(primary.textContent).toBe("登录授权");
    await act(async () => { primary.click(); });

    expect(container.textContent).toContain("登录Synthetic Login");
    expect(container.textContent).toContain("授权范围：fixture:read");
    expect(container.querySelector(".wf-mcp-form-grid")).toBeNull();
    expect(api.extension).not.toHaveBeenCalled();
    expect(api.testExtension).not.toHaveBeenCalled();
  });

  it("keeps a featured row without an explicit mode on the ordinary configuration form", async () => {
    const pinned = item({ id: "pinned-1", title: "Synthetic Pinned", url: "https://pinned.example/mcp" });
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: [pinned], total: 1, recommendedIds: [pinned.id] });
    await render();

    expect(container.querySelector(".wf-mcp-recommended")).toBeNull();
    const primary = container.querySelector<HTMLButtonElement>('[data-mcp-url="https://pinned.example/mcp"] .wf-mcp-card-actions .primary')!;
    expect(primary.textContent).toBe("连接");
    await act(async () => { primary.click(); });
    expect(container.querySelector('input[aria-label="MCP 连接名称"]')).not.toBeNull();
    expect(container.textContent).toContain("连接 Synthetic Pinned");
    expect(api.extension).not.toHaveBeenCalled();
  });

  it("associates a catalog card with an existing connection by URL, including a trailing slash", async () => {
    const quick = item({ id: "quick-1", title: "Synthetic Quick", url: "https://quick.example/mcp", connectMode: "quick" });
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: [quick], total: 1, recommendedIds: [quick.id] });
    await act(async () => {
      root.render(<McpResource environmentRef="local" connections={[{
        connectionKey: "p4:o:synthetic_quick:3", ref: "synthetic_quick", version: 3, disabled: false, hasCredential: false,
        content: { type: "mcp-http", url: "https://quick.example/mcp/", allowedToolNames: [] },
      }]} tools={[]} />);
    });
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });

    const primary = card("https://quick.example/mcp").querySelector<HTMLButtonElement>(".wf-mcp-card-actions .primary")!;
    expect(primary.textContent).toBe("配置");
    expect(container.textContent).toContain("已连接");
  });

  it("renders the platform Qichacha login card once in the data grid and cancels without writing", async () => {
    const platform = item({
      id: "platform-qichacha-company", source: "platform", sourceId: "qichacha-company",
      name: "Qichacha 企业工商", title: "企查查企业工商",
      url: "https://agent.qcc.com/mcp/company/stream", authHint: "oauth",
      category: "data", categoryLabel: "数据服务", featured: true, recommended: true,
      connectMode: "login", oauthScopes: ["mcp:tools"], suggestedRef: "qichacha_company",
    });
    const duplicate = item({
      id: "admin-duplicate", title: "管理员重复项", url: "https://agent.qcc.com/mcp/company/stream/",
      featured: true, recommended: true, connectMode: "config",
    });
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: [platform, duplicate], total: 2, recommendedIds: [platform.id, duplicate.id] });

    await render();

    expect(container.querySelectorAll('section[aria-label="数据服务"] [data-mcp-url="https://agent.qcc.com/mcp/company/stream"]')).toHaveLength(1);
    const platformCard = card("https://agent.qcc.com/mcp/company/stream");
    expect(platformCard.closest(".wf-mcp-grid")).not.toBeNull();
    expect(platformCard.closest("section")?.textContent).toContain("数据服务");
    expect(platformCard.textContent).toContain("平台内置");
    expect(platformCard.textContent).toContain("企查查企业工商");
    expect(container.textContent).not.toContain("管理员重复项");

    const primary = platformCard.querySelector<HTMLButtonElement>(".wf-mcp-card-actions .primary")!;
    expect(primary.textContent).toBe("登录授权");
    await act(async () => { primary.click(); });

    expect(container.textContent).toContain("登录企查查企业工商");
    expect(container.textContent).toContain("授权范围：mcp:tools");
    expect(container.querySelector('input[aria-label="MCP 连接名称"]')).toBeNull();
    expect(api.extension).not.toHaveBeenCalled();
    expect(api.testExtension).not.toHaveBeenCalled();

    const cancel = [...container.querySelectorAll<HTMLButtonElement>("dialog.wf-mcp-modal button")].find(button => button.textContent === "取消")!;
    await act(async () => { cancel.click(); });
    expect(container.querySelector("dialog.wf-mcp-modal")).toBeNull();
    expect(api.extension).not.toHaveBeenCalled();
    expect(api.testExtension).not.toHaveBeenCalled();
  });

  it("keeps an existing platform connection matched by URL instead of starting a new login", async () => {
    const platform = item({
      id: "platform-qichacha-company", source: "platform", sourceId: "qichacha-company",
      name: "Qichacha 企业工商", title: "企查查企业工商",
      url: "https://agent.qcc.com/mcp/company/stream", authHint: "oauth",
      category: "data", categoryLabel: "数据服务", featured: true, recommended: true,
      connectMode: "login", oauthScopes: ["mcp:tools"], suggestedRef: "qichacha_company",
    });
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, items: [platform], total: 1, recommendedIds: [platform.id] });
    await act(async () => {
      root.render(<McpResource environmentRef="local" connections={[{
        connectionKey: "p4:o:existing_qichacha:2", ref: "existing_qichacha", version: 2, disabled: false, hasCredential: true,
        content: { type: "mcp-http", url: "https://agent.qcc.com/mcp/company/stream/", authType: "oauth", allowedToolNames: [] },
      }]} tools={[]} />);
    });
    await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });

    const primary = card("https://agent.qcc.com/mcp/company/stream").querySelector<HTMLButtonElement>(".wf-mcp-card-actions .primary")!;
    expect(primary.textContent).toBe("配置");
    expect(container.textContent).toContain("已连接");
    await act(async () => { primary.click(); });
    expect(container.textContent).toContain("配置 MCP 连接");
    expect(container.textContent).not.toContain("登录企查查企业工商");
    expect(container.querySelector('input[aria-label="MCP 连接名称"]')).not.toBeNull();
    expect(api.extension).not.toHaveBeenCalled();
    expect(api.testExtension).toHaveBeenCalledWith("local", { ref: "existing_qichacha", version: 2 });
  });

  it("saves recommendation metadata through the admin supplement API", async () => {
    api.mcpMarket.mockResolvedValue({ ...emptyMarket, canAdmin: true, categories: [{ key: "data", label: "数据服务", count: 0 }] });
    await render();

    const admin = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("补充目录"));
    await act(async () => { admin!.click(); });
    setInput(container.querySelector<HTMLInputElement>('input[placeholder="例如 内部知识库 MCP"]')!, "Synthetic Admin");
    setInput(container.querySelector<HTMLInputElement>('input[placeholder="https://example.com/mcp"]')!, "https://admin.example/mcp");
    const featured = container.querySelector<HTMLInputElement>(".wf-resource-checkbox input[type=checkbox]")!;
    await act(async () => { featured.click(); });
    setSelect(container.querySelector<HTMLSelectElement>('select[aria-label="推荐连接方式"]')!, "quick");
    await act(async () => {
      [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "保存补充项")!.click();
    });

    expect(api.supplementMcpMarket).toHaveBeenCalledWith(expect.objectContaining({
      title: "Synthetic Admin",
      url: "https://admin.example/mcp",
      featured: true,
      connectMode: "quick",
      authHint: "none",
      oauthScopes: [],
    }));
  });
});
