import { describe, expect, it } from "vitest";
import { validateDraftDependencies, type BrowserSyncedDocument } from "./browserDraftDependencies";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "./factory";
import { publicMcpConnectionSchema, publicMcpTools } from "./publicMcpConnections";
import { publicHttpConnectionSchema, publicHttpTool } from "./publicHttpConnections";
import type { WorkflowDocumentV2 } from "./types";

const connection = {
  id: "fedcba98-7654-4321-8123-123456789abc",
  version: 1,
  url: "https://photon.komoot.io/reverse?osm_tag=tourism&osm_tag=historic",
};

function workflow(name: string): WorkflowDocumentV2 {
  const definition = createWorkflowV2(name);
  definition.workflowId = crypto.randomUUID();
  definition.revision = 1;
  return { definition, editor: createEditorV2(definition) };
}

function attach(parent: WorkflowDocumentV2, child: WorkflowDocumentV2, revision = child.definition.revision) {
  const node = createNodeV2("core.subgraph", "reference");
  node.label = child.definition.name;
  node.config = { workflowRef: { workflowId: child.definition.workflowId, revision }, environmentRef: "browser" };
  parent.definition.nodes.push(node);
}

describe("browser draft dependencies", () => {
  it("validates only the pinned transitive versions and the HTTP contracts those nodes use", async () => {
    const root: BrowserSyncedDocument = workflow("Parent");
    const middle = workflow("Middle");
    const leaf = workflow("Leaf");
    attach(root, middle);
    attach(middle, leaf);
    const tool = await publicHttpTool(connection);
    const lookup = createNodeV2("core.tool", "lookup");
    lookup.label = "Lookup";
    lookup.config = { toolRef: tool.ref, contractDigest: tool.contractDigest };
    leaf.definition.nodes.push(lookup);
    root.dependencies = { version: 1, workflows: [middle, leaf], publicConnections: [connection] };
    await expect(validateDraftDependencies(root)).resolves.toBeUndefined();

    leaf.definition.revision += 1;
    await expect(validateDraftDependencies(root)).rejects.toThrow(/Leaf.*固定子流程版本/);
    leaf.definition.revision -= 1;

    root.dependencies.publicConnections[0] = { ...connection, url: "https://photon.komoot.io/reverse?osm_tag=leisure" };
    await expect(validateDraftDependencies(root)).rejects.toThrow(/Lookup.*公开连接/);
  });

  it("accepts only approved unauthenticated endpoints and known static parameters", () => {
    expect(publicHttpConnectionSchema.safeParse(connection).success).toBe(true);
    for (const url of [
      "https://photon.komoot.io/reverse?token=credential",
      "https://photon.komoot.io/reverse?osm_tag=credential",
      "https://user:password@photon.komoot.io/reverse",
      "https://photon.komoot.io.evil.example/reverse",
      "https://127.0.0.1/v1/forecast",
      "http://photon.komoot.io/reverse",
      "https://photon.komoot.io/reverse#credential",
    ]) {
      expect(publicHttpConnectionSchema.safeParse({ ...connection, url }).success).toBe(false);
    }
    expect(publicHttpConnectionSchema.safeParse({ ...connection, apiKey: "example" }).success).toBe(false);
  });

  it("restores only approved MCP tool contracts without portable credentials", async () => {
    const candidate = {
      id: connection.id, version: 1, url: "https://mcp.exa.ai/mcp", tools: ["web_search_exa", "web_fetch_exa"],
    };
    const spec = publicMcpConnectionSchema.parse(candidate);
    const tools = await publicMcpTools(spec);
    expect(tools.map(tool => tool.contractDigest)).toEqual([
      "a7e59c6fbbd2e5a3f243ed0cd658a088c780c77a6d1cd1b2114e236e00b2ac85",
      "4a075ab90ff2abd1f36a0fc8739bedb516c21f71768f66709aa7ec08907ae346",
    ]);
    const [search] = tools;
    expect(search.declaredReadOnly).toBe(true);
    expect(publicMcpConnectionSchema.safeParse({ ...candidate, url: candidate.url + "?exaApiKey=secret" }).success).toBe(false);
    expect(publicMcpConnectionSchema.safeParse({ ...candidate, authorization: "secret" }).success).toBe(false);
    expect(publicMcpConnectionSchema.safeParse({ ...candidate, tools: ["other"] }).success).toBe(false);
    expect(publicMcpConnectionSchema.safeParse({ ...candidate, tools: ["web_search_exa", "web_search_exa"] }).success).toBe(false);

    const root: BrowserSyncedDocument = workflow("Parent");
    const child = workflow("Pinned child");
    attach(root, child);
    const lookup = createNodeV2("core.tool", "lookup");
    lookup.config = { toolRef: search.ref, contractDigest: search.contractDigest };
    child.definition.nodes.push(lookup);
    const selected = { ...spec, tools: ["web_search_exa" as const] };
    root.dependencies = { version: 1, workflows: [child], publicConnections: [], publicMcpConnections: [selected] };
    await expect(validateDraftDependencies(root)).resolves.toBeUndefined();
    root.dependencies.publicMcpConnections = [spec];
    await expect(validateDraftDependencies(root)).rejects.toThrow(/未被工作流引用/);
    root.dependencies.publicMcpConnections = [selected];
    lookup.config.contractDigest = "another-contract";
    await expect(validateDraftDependencies(root)).rejects.toThrow(/核对连接版本/);
  });

  it("rejects unreferenced dependency snapshots and unreferenced connections", async () => {
    const root: BrowserSyncedDocument = workflow("Parent");
    root.dependencies = { version: 1, workflows: [], publicConnections: [connection] };
    await expect(validateDraftDependencies(root)).rejects.toThrow(/未被工作流引用/);
    root.dependencies = { version: 1, workflows: [workflow("Unrelated")], publicConnections: [] };
    await expect(validateDraftDependencies(root)).rejects.toThrow(/未引用的版本/);
  });
});
