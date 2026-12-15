import { expect, it } from "vitest";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "./factory";
import { teachingPack, resourceList } from "./teachingPack";
function doc(id: string) {
  const definition = { ...createWorkflowV2(), workflowId: id, revision: 2 };
  return { definition, editor: createEditorV2(definition) };
}
it("projects resources without credentials and does not mutate the source", () => {
  const root = doc("root"),
    tool = createNodeV2("core.tool", "api");
  tool.config.toolRef = "browser:private";
  root.definition.nodes.push(tool);
  const copy = teachingPack({ root, children: [] });
  expect(JSON.stringify(copy)).not.toContain("browser:private");
  expect(tool.config.toolRef).toBe("browser:private");
  expect(resourceList(copy)).toHaveLength(1);
  expect(teachingPack(copy)).toEqual(copy);
});
it("freezes only reachable exact revisions", () => {
  const root = doc("main"),
    child = doc("child"),
    sub = createNodeV2("core.subgraph", "sub");
  sub.config = {
    workflowRef: { workflowId: "child", revision: 2 },
    environmentRef: "browser",
    stateMode: "independent",
  };
  root.definition.nodes.push(sub);
  expect(() => teachingPack({ root, children: [] })).toThrow();
  expect(() => teachingPack({ root, children: [child, child] })).toThrow();
  expect(teachingPack({ root, children: [child] }).children).toEqual([child]);
});
it("rejects inconsistent layouts and dangling edges", () => {
  const root = doc("main");
  root.editor.definitionRevision = 1;
  expect(() => teachingPack({ root, children: [] })).toThrow();
  root.editor.definitionRevision = 2;
  root.definition.transitions[0].to = "missing";
  expect(() => teachingPack({ root, children: [] })).toThrow();
});
it("keeps prompts but removes provider and model identities from nested workflows", () => {
  const root = doc("main"),
    child = doc("child"),
    sub = createNodeV2("core.subgraph", "sub");
  sub.config = {
    workflowRef: { workflowId: "child", revision: 2 },
    environmentRef: "browser",
    stateMode: "independent",
  };
  root.definition.nodes.push(sub);
  const llm = createNodeV2("core.llm", "ask");
  Object.assign(llm.config, {
    providerRef: "private-provider",
    modelRef: "private-model",
    prompt: { system: [], messages: [{ role: "user", content: [{ type: "text", text: "示例文本" }] }] },
  });
  child.definition.nodes.push(llm);
  const result = teachingPack({ root, children: [child] });
  expect(JSON.stringify(result)).not.toContain("private-");
  expect(result.children[0].definition.nodes.find(node => node.id === "ask")?.config).toMatchObject({
    providerRef: "",
    modelRef: "",
    prompt: { system: [], messages: [{ role: "user", content: [{ type: "text", text: "示例文本" }] }] },
  });
  expect(resourceList(result)).toHaveLength(1);
});

it("preserves checked public hints across author and server projections without a local binding",()=>{
  const root=doc("lesson");
  const tool=createNodeV2("core.tool","lookup");
  Object.assign(tool.config,{toolRef:"private-ref",contractDigest:"private-digest"});
  root.definition.nodes.push(tool);
  const hint={node:tool.id,name:"Lookup",kind:"mcp",method:"GET",auth:"none",url:"https://example.org/mcp",
    readOnly:true,destructive:false,operation:"lookup",signature:"1".repeat(64)} as const;
  const pack=teachingPack({root:{...root,resourceHints:[hint]},children:[]});
  expect(teachingPack(pack).root.resourceHints).toEqual([hint]);
  expect(JSON.stringify(pack)).not.toContain("private-");
  expect(()=>teachingPack({...pack,root:{...root,resourceHints:[{...hint,url:"https://example.org/api?key=private"}]}})).toThrow();
});
