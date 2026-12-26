import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import handler from "../../api/_handlers/classwork";

const server = vi.hoisted(() => vi.fn());
vi.mock("../../api/_lib/supabase.js", () => ({
  createServerSupabase: server, createUserSupabase: async () => ({ user: { id: "owner" } }),
}));

async function read(action: string, rows: unknown[], id?: string) {
  const received: URL[] = [];
  server.mockReturnValue(createClient("https://example.invalid", "test", {global: {
    fetch: async input => {
      received.push(new URL(String(input)));
      const query=received[received.length-1].searchParams;
      const frozen=query.has("artifact->>workflowId");
      return Response.json(action!=="own-workflow" ? rows :
        rows.filter(row=>!!(row as {artifact?:unknown}).artifact===frozen));
    },
  }}));
  const status = vi.fn(), json = vi.fn();
  const res = { status, json, setHeader: vi.fn() };
  status.mockReturnValue(res);
  await handler({method:"GET",query:{ action, id }} as unknown as VercelRequest, res as unknown as VercelResponse);
  const own = action === "own-workflow";
  const fallback = own && !rows.some(row => (row as {artifact?:unknown}).artifact);
  expect(received).toHaveLength(fallback ? 2 : 1);
  for (const request of received)
    expect(request.searchParams.get("delivery.student_id")).toBe("eq.owner");
  if (own) {
    expect(received[0].searchParams.get("artifact->>workflowId")).toBe("eq." + id);
    expect(received[0].searchParams.get("limit")).toBe("1");
  }
  return {url: received[received.length-1], status: status.mock.calls[0][0], body: json.mock.calls[0][0]};
}

describe("class submission work projections", () => {

  it("keeps withdrawn submissions in history instead of deleting or renumbering them", async () => {
    const row = {id:"withdrawn", created_at:"2026-12-11", status:"accepted", withdrawn_at:"2026-12-12T00:00:00Z", withdrawal_source:"panel",
      delivery:{id:"delivery", release:{class_id:"class",course_id:"course",task_id:"task",draft_revision:1,title:"Task",course:"Course",teaching_classes:{name:"Class"}}}};
    const {status, body, url} = await read("my-receipts", [row]);
    expect(status).toBe(200);
    expect(url.searchParams.get("select")).toContain("withdrawn_at");
    expect(body.receipts[0]).toMatchObject({
      id:"withdrawn", attempt:1, status:"accepted",
      withdrawnAt:"2026-12-12T00:00:00Z", withdrawalSource:"panel",
    });
  });
  it("indexes historical runs by their actual work ids using one bounded scalar query", async () => {
    const row = {id:"receipt", created_at:"2026-12-10", status:"submitted", delivery:{id:"delivery", release:{teaching_classes:{name:"Class"}}},
      w0id:"work", w0name:"My workflow", w0revision:"3", w0run:"first", w0case:"a",
      w11id:"other", w11name:"Another workflow", w11revision:"2", w11run:"last", w11case:"b"};
    const {url, body, status} = await read("my-receipts", [row]);
    expect(status).toBe(200);
    expect(url.href.length).toBeLessThan(6000);
    expect(url.searchParams.get("select")).toContain("w11id:runs->11->document->definition->>workflowId");
    expect(body.receipts[0].workflows).toEqual([
      {workflowId:"work",name:"My workflow",revision:3,runId:"first",caseId:"a"},
      {workflowId:"other",name:"Another workflow",revision:2,runId:"last",caseId:"b"},
    ]);
  });

  it("reads a submitted definition without fetching or fabricating a run", async () => {
    const root={definition:{workflowId:"root"},editor:{workflowId:"root"}};
    const artifact={workflowId:"work",revision:7,pack:{root,children:[]}};
    const {url,status,body}=await read("own-workflow",[{artifact,created_at:"2026-12-12"}],"work");
    expect(status).toBe(200);
    expect(url.searchParams.get("select")).not.toContain("runs");
    expect(body.document.definition).toEqual({workflowId:"work",revision:7});
    expect(body.document.editor).toEqual({workflowId:"work",definitionRevision:7});
    expect(body).not.toHaveProperty("runs");
  });

  it("sends a JSONB exact-ID filter and returns only the chosen work and pinned definitions", async () => {
    const doc = (id: string, revision: number) => ({definition:{workflowId:id,revision}});
    const latest = doc("work", 3);
    const {url, status, body} = await read("own-workflow", [{runs:[
      {document:doc("work",2)}, {document:doc("other",9)}, {document:latest, references:[], finishedAt:"2026-12-10"},
    ]}], "work");
    expect(url.searchParams.get("runs")).toBe('cs.[{"document":{"definition":{"workflowId":"work"}}}]');
    expect(url.searchParams.get("limit")).toBe("1");
    expect(status).toBe(200);
    expect(body).toEqual({ownerId:"owner", document:latest, references:[], updatedAt:"2026-12-10"});
    expect((await read("own-workflow", [], "missing")).status).toBe(404);
  });
});

it("counts only pending and accepted work in each teacher publication round", async () => {
  const rounds = ["old", "current"];
  const states = ["submitted", "accepted", "needs_revision", undefined, "needs_revision"];
  const tables = {
    profiles: [{role: "teacher"}],
    teaching_classes: [{id: "class", name: "Class"}],
    class_task_releases: rounds.map(round_id => ({
      id: "release-" + round_id, round_id, class_id: "class", course_id: "course", task_id: "task", draft_revision: 1,
      title: "Original task", acceptanceCriteria: ["Complete"],
    })),
    class_task_rounds: rounds.map((round_id, index) => ({round_id, ordinal: index + 1})),
    class_task_deliveries: states.map((_, index) => ({
      id: String(index), round_id: index === 4 ? "current" : "old",
      release_id: index === 4 ? "release-current" : "release-old", class_task_releases: {draft_revision: 1},
    })),
    classwork_latest_receipts: states.flatMap((status, index) =>
      status ? [{delivery_id: String(index), status}] : []),
  };
  server.mockReturnValue(createClient("https://example.invalid", "test", {global: {
    fetch: async input => {
      const table = new URL(String(input)).pathname.split("/").pop() as keyof typeof tables;
      return Response.json(tables[table]);
    },
  }}));
  const res = {status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn()};
  await handler({method: "GET", query: {action: "groups"}} as unknown as VercelRequest, res as unknown as VercelResponse);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json.mock.calls[0][0].groups).toMatchObject([
    {roundId: "old", submitted: 2, pending: 1, accepted: 1},
    {roundId: "current", submitted: 0, pending: 0, accepted: 0},
  ]);
  tables.class_task_releases[0].acceptanceCriteria = [];
  await handler({method: "GET", query: {action: "groups"}} as unknown as VercelRequest, res as unknown as VercelResponse);
  expect(res.status).toHaveBeenLastCalledWith(200);
  expect(res.json.mock.calls[1][0].groups).toMatchObject([
    {roundId: "old", submitted: 2, pending: 0, accepted: 1},
    {roundId: "current", submitted: 0, pending: 0, accepted: 0},
  ]);
});
