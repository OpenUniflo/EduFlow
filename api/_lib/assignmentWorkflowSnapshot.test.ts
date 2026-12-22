import {parseAssignmentResponse} from "./assignmentEvaluator";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { freezeAssignmentWorkflow, freezeBrowserReferences } from "./assignmentWorkflowSnapshot";
import { workflowDigest } from "./workflowV2Protocol";

type Row = Record<string, unknown>;

function definition(workflowId: string, revision: number, name: string, extra: Row = {}): Row {
  return { schemaVersion: "2.0", workflowId, revision, name, nodes: [], transitions: [], ...extra };
}

function referenceNode(id: string, workflowId: string, revision: number, environmentRef: string) {
  return { id, type: "core.subgraph", config: { workflowRef: { workflowId, revision }, environmentRef } };
}

function fakeClient(tables: Record<string, Row[]>) {
  const reads: string[] = [];
  const client = {
    from(table: string) {
      reads.push(table);
      let rows = [...(tables[table] ?? [])];
      const query = {
        select() { return query; },
        eq(key: string, value: unknown) { rows = rows.filter((row) => row[key] === value); return query; },
        async maybeSingle() { return { data: rows[0] ?? null, error: null }; },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, reads };
}

const runId = "11111111-1111-4111-8111-111111111111";
const launch = { courseId: "course", assignmentId: "task", workflowTemplateId: "root" };

function run(registrySnapshot: unknown, definitionHash: string, output: unknown = null): Row {
  return {
    run_id: runId, owner_user_id: "learner", workflow_id: "root", revision: 1, mode: "live", status: "success",
    definition_hash: definitionHash, environment_ref: "local",
    launch_context: launch, registry_snapshot: registrySnapshot, output,
  };
}

function revision(root: Row, definitionHash: string): Row {
  return { owner_user_id: "learner", workflow_id: "root", revision: 1, definition_hash: definitionHash, definition: root };
}

describe("Assignment Workflow frozen references", () => {
  it("takes the result presentation from the saved Run, independently of the current editor", async () => {
    const root = definition("root", 1, "Root", { nodes: [] });
    const hash = "root-definition-hash";
    const resultPresentation = { mode: "fields", fields: ["total", "answer"] };
    const { client } = fakeClient({
      workflow_live_runs: [run({ editorSnapshot: { resultPresentation } }, hash, { total: 2, answer: "结论" })],
      workflow_revisions: [revision(root, hash)],
    });

    const snapshot = await freezeAssignmentWorkflow(client, "learner", "course", "task", "root", runId);
    expect(snapshot.resultPresentation).toEqual(resultPresentation);
    expect(snapshot.output).toEqual({ total: 2, answer: "结论" });
  });

  it("persists the complete nested closure with only whitelisted child fields", async () => {
    const root = definition("root", 1, "Root", {
      nodes: [referenceNode("call-child", "child", 2, "local")],
      variables: { clientSecret: "root-secret" },
    });
    const child = definition("child", 2, "Child", {
      nodes: [referenceNode("call-grand", "grand", 1, "remote")],
      variables: { apiKey: "sk-live-child" },
    });
    const grand = definition("grand", 1, "Grand", { nodes: [], variables: { clientSecret: "grand-secret" } });
    const hash = "root-definition-hash";
    const registry = {
      workflowReferences: {
        version: 1, root: { workflowId: "root", revision: 1 }, rootEnvironmentRef: "local",
        targets: [
          { workflowId: "child", revision: 2, environmentRef: "local", definition: child },
          { workflowId: "grand", revision: 1, environmentRef: "remote", definition: grand },
        ],
        environments: [{
          environmentRef: "remote", environmentRevision: "env-9",
          registrySnapshot: { providers: [{ secretRef: "vault:SHOULD_NOT_LEAK" }], variables: { token: "SHOULD_NOT_LEAK" } },
        }],
      },
      editorSnapshot: { layout: "SHOULD_NOT_LEAK" },
    };
    const { client, reads } = fakeClient({
      workflow_live_runs: [run(registry, hash, { summary: "frozen", apiKey: "sk-live-output" })],
      workflow_revisions: [revision(root, hash)],
    });

    const snapshot = await freezeAssignmentWorkflow(client, "learner", "course", "task", "root", "11111111-1111-4111-8111-111111111111");

    expect(reads).toEqual(["workflow_live_runs", "workflow_revisions"]);
    expect(snapshot).toMatchObject({ workflowId: "root", revision: 1, definitionHash: hash, name: "Root" });
    expect(snapshot.references).toHaveLength(2);
    expect(snapshot.references?.[0]).toEqual({
      workflowId: "child", revision: 2, name: "Child", environmentRef: "local",
      definitionHash: await workflowDigest(child),
      definition: expect.objectContaining({ workflowId: "child", revision: 2, name: "Child", variables: { apiKey: "[REDACTED]" } }),
    });
    expect(snapshot.references?.[1]).toMatchObject({ workflowId: "grand", revision: 1, name: "Grand", environmentRef: "remote" });
    expect(Object.keys(snapshot.references?.[0] ?? {}).sort()).toEqual(["definition", "definitionHash", "environmentRef", "name", "revision", "workflowId"]);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("SHOULD_NOT_LEAK");
    expect(serialized).not.toContain("sk-live");
    expect(snapshot).not.toHaveProperty("environments");
    expect(snapshot).not.toHaveProperty("registrySnapshot");
  });

  it("keeps old no-reference runs compatible", async () => {
    const root = definition("root", 1, "Legacy Root");
    const hash = "legacy-hash";
    const { client } = fakeClient({
      workflow_live_runs: [run({}, hash)],
      workflow_revisions: [revision(root, hash)],
    });

    const snapshot = await freezeAssignmentWorkflow(client, "learner", "course", "task", "root", "11111111-1111-4111-8111-111111111111");
    expect(snapshot.references).toBeUndefined();
    expect(snapshot).toMatchObject({ workflowId: "root", name: "Legacy Root", definitionHash: hash });
  });

  it("rejects a missing expected closure instead of falling back to a mutable target head", async () => {
    const root = definition("root", 1, "Root", { nodes: [referenceNode("call-child", "child", 2, "local")] });
    const hash = "root-definition-hash";
    const { client, reads } = fakeClient({
      workflow_live_runs: [run({}, hash)],
      workflow_revisions: [revision(root, hash)],
    });

    await expect(freezeAssignmentWorkflow(client, "learner", "course", "task", "root", "11111111-1111-4111-8111-111111111111"))
      .rejects.toMatchObject({ status: 409, code: "assignment_workflow_snapshot_unavailable" });
    expect(reads).toEqual(["workflow_live_runs", "workflow_revisions"]);
  });

  it("rejects an incomplete transitive closure and a mismatched frozen root", async () => {
    const root = definition("root", 1, "Root", { nodes: [referenceNode("call-child", "child", 2, "local")] });
    const child = definition("child", 2, "Child", { nodes: [referenceNode("call-grand", "grand", 1, "local")] });
    const hash = "root-definition-hash";
    const incomplete = {
      workflowReferences: {
        version: 1, root: { workflowId: "root", revision: 1 }, rootEnvironmentRef: "local",
        targets: [{ workflowId: "child", revision: 2, environmentRef: "local", definition: child }],
        environments: [],
      },
    };
    const incompleteClient = fakeClient({
      workflow_live_runs: [run(incomplete, hash)],
      workflow_revisions: [revision(root, hash)],
    });
    await expect(freezeAssignmentWorkflow(incompleteClient.client, "learner", "course", "task", "root", "11111111-1111-4111-8111-111111111111"))
      .rejects.toMatchObject({ status: 409, code: "assignment_workflow_snapshot_invalid" });

    const mismatched = {
      workflowReferences: {
        version: 1, root: { workflowId: "root", revision: 2 }, rootEnvironmentRef: "local",
        targets: [{ workflowId: "child", revision: 2, environmentRef: "local", definition: child }],
        environments: [],
      },
    };
    const mismatchedClient = fakeClient({
      workflow_live_runs: [run(mismatched, hash)],
      workflow_revisions: [revision(root, hash)],
    });
    await expect(freezeAssignmentWorkflow(mismatchedClient.client, "learner", "course", "task", "root", "11111111-1111-4111-8111-111111111111"))
      .rejects.toMatchObject({ status: 409, code: "assignment_workflow_snapshot_invalid" });
  });
});

it("verifies every browser child at the submitted revision and rejects unrelated definitions", async()=>{
  const child=definition("child",3,"Child");
  const root=definition("root",1,"Root",{nodes:[referenceNode("call","child",3,"browser")]});
  const artifact={workflowId:"root",revision:1,name:"Root",definition:root,templateId:"root",output:null};
  const target={workflowId:"child",revision:3,name:"Child",environmentRef:"browser",definition:child};
  await expect(freezeBrowserReferences(artifact)).rejects.toThrow();
  for(const references of [[target,target],[{...target,revision:4}],[{...target,environmentRef:"other"}],
    [{...target,definition:{...child,nodes:[referenceNode("loop","root",1,"browser")]}}]]) {
    await expect(freezeBrowserReferences({...artifact,references})).rejects.toThrow();
  }
  const frozen=await freezeBrowserReferences({...artifact,references:[target]});
  expect(frozen).toEqual([{...target,definitionHash:await workflowDigest(child)}]);
  const retry=parseAssignmentResponse({kind:"workflow",runId,browserArtifact:{...artifact,references:[target]}});
  expect(retry).not.toBeNull();
  expect(parseAssignmentResponse({kind:"workflow",runId,workflowSnapshot:{...artifact,origin:"browser",references:frozen}})).toEqual(retry);
});
