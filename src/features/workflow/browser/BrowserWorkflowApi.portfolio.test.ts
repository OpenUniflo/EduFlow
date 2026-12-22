import type { LocalDocument } from "./browserDraftSync";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserWorkflowApi } from "./BrowserWorkflowApi";
import { createEditorV2, createNodeV2, createWorkflowV2 } from "../domain/v2/factory";

const mocks = vi.hoisted(() => ({
  account: "learner", records: new Map<string, unknown>(), request: vi.fn(),
}));
vi.mock("@/shared/api/supabaseClient", () => ({
  supabaseClient: { auth: { getSession: async () => ({data:{session:{user:{id:mocks.account}}}}) } },
}));
vi.mock("@/shared/api/apiClient", async importOriginal => ({
  ...await importOriginal<typeof import("@/shared/api/apiClient")>(), apiRequest: mocks.request,
}));
vi.mock("@/shared/browser/accountStore", () => ({
  readAccountData: async (id: string, key: string) => mocks.records.get(id + ":" + key),
  updateAccountData: async (id: string, key: string, change: (current: unknown) => unknown) => {
    const next = change(mocks.records.get(id + ":" + key));
    mocks.records.set(id + ":" + key, next);
    return next;
  },
}));

function document(id: string, revision: number) {
  const definition = { ...createWorkflowV2("流程"), workflowId: id, revision };
  return {definition, editor: { ...createEditorV2(definition), editorRevision: 7 }};
}
const source = document("course-work", 4);
const childNode = createNodeV2("core.subgraph", "call");
childNode.config = { workflowRef: { workflowId: "child", revision: 3 }, environmentRef: "browser" };
source.definition.nodes.splice(1, 0, childNode);
source.editor = { ...createEditorV2(source.definition), editorRevision: 7 };
const summary = { workflowId: "course-work", revision: 4, name: "流程", description: "", sourceName: "课程", updatedAt: "2026-12-10T02:00:00Z" };
const api = new BrowserWorkflowApi();

beforeEach(() => {
  mocks.records.clear();
  mocks.account = "learner";
  mocks.request.mockReset().mockResolvedValue({
    ownerId: "learner", document: structuredClone(source), references: [document("child", 3).definition, document("unrelated", 1).definition], updatedAt: summary.updatedAt,
  });
});

describe("course workflow works", () => {
  it("keeps the execution revision after moving nodes and still rejects stale editors", async () => {
    const opened = await api.get("course-work");
    const layout = await api.saveEditor(opened.editor, 7);
    expect(layout.editorRevision).toBe(8);
    const moved = await api.get("course-work");
    expect(moved.definition).toEqual(opened.definition);
    expect(moved.editor).toMatchObject({ definitionRevision: 4, editorRevision: 8 });
    await expect(api.saveEditor(opened.editor, 7)).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
    const saved = await api.save({ ...moved.definition, name: "调整逻辑" }, moved.editor, 4, 8);
    expect(saved).toMatchObject({ revision: 5, editorRevision: 9 });
    await expect(api.saveEditor(moved.editor, 9)).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
    expect((await api.get("course-work", 4)).definition).toEqual(opened.definition);
  });

  it("lists a submitted work once, then opens its ordinary working document and pinned children on a fresh device", async () => {
    expect(await api.portfolioWorkflows([summary, summary])).toEqual([summary]);
    expect(mocks.request).not.toHaveBeenCalled();
    const opened = await api.get("course-work");
    expect(opened).toEqual(source);
    expect(mocks.request.mock.calls[0][0]).toContain("action=own-workflow");
    expect((await api.get("child", 3)).definition.workflowId).toBe("child");
    await api.rename("course-work", 4, "我的修改");
    expect((await api.get("course-work")).definition.name).toBe("我的修改");
    expect((await api.get("course-work", 4)).definition.name).toBe("流程");
    expect(mocks.request).toHaveBeenCalledTimes(1);
    const works = await api.portfolioWorkflows([summary]);
    expect(works.map(work => work.workflowId)).not.toContain("unrelated");
    expect(works.filter(w => w.workflowId === "course-work")).toMatchObject([{name: "我的修改", revision: 5, sourceName:"课程"}]);
  });

  it("leaves a deliberately removed draft out of the library and keeps the receipt on the server", async () => {
    await api.get("course-work");
    await api.remove("course-work", 4);
    expect((await api.portfolioWorkflows([summary])).map(w => w.workflowId)).not.toContain("course-work");
    await expect(api.get("course-work")).rejects.toMatchObject({status:404});
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it("rejects a mismatched account before writing any submitted work", async () => {
    mocks.account = "someone-else";
    await expect(api.get("course-work")).rejects.toMatchObject({status:404});
    expect(mocks.records.size).toBe(0);
  });
});

it("imports a private copy, configures shared uses across pinned children atomically and retains history", async()=>{
  const other = new BrowserWorkflowApi();
  const env=await other.environments();
  env.items[0].providers=[{ref:"mine",name:"测试连接",modelRefs:["model"]}];
  vi.spyOn(other,"environments").mockResolvedValue(env);
  vi.spyOn(other,"tools").mockResolvedValue({items:[]});
  const root=structuredClone(source);
  const child=document("child",3);
  for(const doc of [root,child]){
    const n=createNodeV2("core.llm","ask");
    n.config.providerRef="sender";
    n.config.modelRef="old";
    doc.definition.nodes.push(n);
  }
  const {portablePackage,packageNeeds}=await import("../domain/v2/workflowPackage");
  const pack=portablePackage({format:"eduflow.workflow",version:1,root,children:[child]});
  const id=await other.importPackage(pack,{});
  expect(id).not.toEqual(root.definition.workflowId);
  const first=await other.get(id);
  const unbound=await other.packageSource(first,false);
  const [need]=packageNeeds(unbound);
  expect(need.uses).toHaveLength(2);
  const choice={[need.key]:{label:"测试",ref:"mine",model:"model"}};
  const saved=await other.configurePackage(first,choice);
  expect(saved.definition.revision).toBe(2);
  const resolved=await other.packageSource(saved,false);
  expect(packageNeeds(resolved)).toEqual([]);
  expect(resolved.children[0].definition.revision).toBe(2);
  expect(resolved.children[0].definition.nodes[2]?.config.providerRef).toBe("mine");
  expect((await other.get(id,1)).definition).toEqual(first.definition);
  await expect(other.configurePackage(first,choice)).rejects.toThrow(/已更新/);
  mocks.account="unrelated";
  expect(await other.portfolioWorkflows([])).toEqual([]);
  expect(mocks.request).not.toHaveBeenCalled();
});

describe("browser cloud draft updates", () => {
  const old = document("work", 5);
  const remote = document("work", 6);
  function serve(doc = remote, version = 2) {
    mocks.request.mockResolvedValue({ items: [{ workflow_id: "work", version, document: doc }] });
  }
  it("reads a missing cloud workflow automatically without an upload or a duplicate", async () => {
    serve();
    expect((await api.checkCloudDocuments("auto","work")).updated).toBe(1);
    expect((await api.get("work")).definition.revision).toBe(6);
    expect((await api.checkCloudDocuments("auto")).updated).toBe(0);
    expect(mocks.request.mock.calls.every(call=>!call[1]?.method)).toBe(true);
  });

  it("keeps server modification time across read-only pulls and protects local edits", async () => {
    const modified = "2025-01-01T10:00:00.000Z";
    serve();
    await api.checkCloudDocuments("auto");
    mocks.request.mockResolvedValue({ items: [{
      workflow_id: "work", version: 2, document: remote, updated_at: modified
    }] });
    await api.checkCloudDocuments("auto");
    const first = (await api.list()).items[0];
    expect(first).toMatchObject({ storage: "synced", updatedAt: modified });
    expect((await api.checkCloudDocuments("auto")).updated).toBe(0);
    expect((await api.list()).items[0]).toEqual(first);
    const entry = (mocks.records.get("learner:workflows") as { documents: Record<string, LocalDocument> }).documents.work;
    entry.document.editor.editorRevision++;
    entry.updatedAt = "2025-02-01T10:00:00.000Z";
    expect((await api.list()).items[0]).toMatchObject({ storage: "modified", updatedAt: entry.updatedAt });
  });

  function legacy() {
    mocks.records.set("learner:workflows", { documents: { work: { document: structuredClone(old), createdAt: "a", updatedAt: "a" } }, runs: {} });
    mocks.records.set("learner:workflow-sync:work", { enabled: false, version: 1 });
    serve();
  }

  it("updates an untouched legacy download once, retains pinned revisions and can restore the backup", async () => {
    legacy();
    expect(await api.checkCloudDocuments("auto")).toMatchObject({ updated: 1, conflicts: [] });
    expect((await api.get("work")).definition.revision).toBe(6);
    expect(await api.get("work", 5)).toEqual(old);
    expect(await api.syncSettings("work")).toMatchObject({ version: 2, hasBackup: true });
    expect((await api.checkCloudDocuments("auto")).updated).toBe(0);
    await api.restoreSyncBackup(await api.get("work"));
    expect((await api.get("work")).definition.revision).toBe(7);
    expect((await api.checkCloudDocuments("auto")).updated).toBe(0);
    expect((await api.checkCloudDocuments("inspect", "work")).conflicts).toHaveLength(1);
  });

  it("repairs a legacy manual read which advanced only the cloud counter", async () => {
    legacy();
    mocks.records.set("learner:workflow-sync:work", { enabled: true, version: 2 });
    expect((await api.checkCloudDocuments("auto")).updated).toBe(1);
    expect((await api.get("work")).definition.revision).toBe(6);
    legacy();
    mocks.records.set("learner:workflow-sync:work", { enabled: true, version: 2 });
    await api.saveEditor(old.editor, 7);
    expect((await api.checkCloudDocuments("auto")).conflicts).toHaveLength(1);
  });

  it("protects layout edits even when the workflow revision is unchanged, and checks again on confirmation", async () => {
    legacy();
    await api.saveEditor(old.editor, 7);
    const [choice] = (await api.checkCloudDocuments("auto", "work")).conflicts;
    expect(choice.local.editor.editorRevision).toBe(8);
    await api.rename("work", 5, "本机改动");
    await expect(api.resolveCloudConflict(choice, true)).rejects.toThrow("本机版本已变化");
    const [fresh] = (await api.checkCloudDocuments("import")).conflicts;
    serve(document("work", 7), 3);
    await expect(api.resolveCloudConflict(fresh, true)).rejects.toThrow("云端版本已变化");
    expect((await api.get("work")).definition.name).toBe("本机改动");
  });

  it("acknowledges without uploading, permits manual replacement and protects a conflicting revision", async () => {
    legacy();
    await api.rename("work", 5, "我的版本");
    const [choice] = (await api.checkCloudDocuments("auto")).conflicts;
    await api.resolveCloudConflict(choice, false);
    expect((await api.checkCloudDocuments("auto")).conflicts).toEqual([]);
    const [manual] = (await api.checkCloudDocuments("inspect", "work")).conflicts;
    await api.resolveCloudConflict(manual, true);
    expect((await api.get("work", 6)).definition.name).toBe("我的版本");
    expect((await api.get("work")).definition).toMatchObject({ name: "流程", revision: 7 });
    expect(mocks.request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("does not overwrite a new edit made during an upload or accept an older server response", async () => {
    serve(old, 1);
    await api.importCloudDocuments();
    mocks.request.mockImplementationOnce(async () => {
      await api.rename("work", 5, "并发保存");
      return { version: 2 };
    });
    await api.uploadCloudDocument(old, 1, "learner");
    expect((await api.checkCloudDocuments("import")).updated).toBe(0);
    serve(remote, 3);
    expect((await api.checkCloudDocuments("auto")).conflicts).toHaveLength(1);
    expect((await api.get("work")).definition.name).toBe("并发保存");
  });

  it("respects paused sync, archived and removed works, and leaves local data available offline", async () => {
    legacy();
    mocks.records.set("learner:workflow-sync:work", { enabled: false, version: 1, paused: true });
    expect((await api.checkCloudDocuments("auto")).updated).toBe(0);
    mocks.request.mockRejectedValueOnce(new Error("offline"));
    await expect(api.checkCloudDocuments("import")).rejects.toThrow("offline");
    expect(await api.get("work")).toEqual(old);
    await api.archive("work", 5);
    expect((await api.checkCloudDocuments("import")).updated).toBe(0);
    await api.remove("work", 5);
    expect((await api.checkCloudDocuments("auto")).updated).toBe(0);
    await expect(api.get("work")).rejects.toMatchObject({ status: 404 });
  });
});

it("isolates mutable roots and version-pinned children when one saved output feeds two tasks",async()=>{
  const {workflowCopyId}=await import("@/features/course/learningPoints/outputSnapshot");
  const snapshot=crypto.randomUUID(), delivery=crypto.randomUUID();
  const first=workflowCopyId(delivery,snapshot);
  const other=workflowCopyId(crypto.randomUUID(),snapshot);
  const updated=workflowCopyId(delivery,crypto.randomUUID());
  const child=document("child",3);
  for(const id of [first,other,updated]) {
    await api.openClassStarter(id,source,[child]);
    const opened=await api.get(id);
    expect(opened.definition.nodes.find(n=>n.id==="call")?.config.workflowRef)
      .toEqual({workflowId:id+"-sub-1",revision:1});
    expect((await api.get(id+"-sub-1",1)).definition.workflowId).toBe(id+"-sub-1");
    if(id===first) await api.rename(id,1,"编辑甲");
    else expect(opened.definition.name).toBe("流程");
  }
  await api.openClassStarter(first,source,[child]);
  expect((await api.get(first)).definition.name).toBe("编辑甲");
  expect(source.definition.name).toBe("流程");
  expect(child.definition.workflowId).toBe("child");
});

it("reopens a learner's edited round after a starter upgrade without changing the submitted package", async () => {
  const first = crypto.randomUUID(), second = crypto.randomUUID();
  const old = document("starter", 3), next = document("starter", 4);
  old.definition.description = "Version three";
  next.definition.description = "Version four";
  await api.openClassStarter(first, old, []);
  await api.rename(first, 1, "First draft");
  const submitted = await api.packageSource(await api.get(first), true);
  const frozen = structuredClone(submitted);
  await api.rename(first, 2, "Revision after feedback");
  await api.openClassStarter(second, next, []);
  const reopened = new BrowserWorkflowApi();
  await reopened.openClassStarter(first, old, []);
  expect((await reopened.get(first)).definition).toMatchObject({
    name: "Revision after feedback", description: "Version three", revision: 3,
  });
  expect((await reopened.get(second)).definition).toMatchObject({
    name: "流程", description: "Version four", revision: 1,
  });
  expect(submitted).toEqual(frozen);
  expect(submitted.root.definition).toMatchObject({name:"First draft",description:"Version three"});
});
