import { releaseHeaders } from "../_lib/http.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createUserSupabase = vi.hoisted(() => vi.fn());
const createServerSupabase = vi.hoisted(() => vi.fn());
const requirePublishedCourse = vi.hoisted(() => vi.fn());
vi.mock("../_lib/supabase.js", () => ({ createUserSupabase, createServerSupabase }));
vi.mock("../_lib/courseMembership.js", () => ({ requirePublishedCourse }));

import handler, { fetchAllNavigationRows, fetchNavigationRowsByChunks } from "./navigation";

type Row = Record<string, unknown>;
type Order = { key: string; ascending: boolean };

function query(rows: Row[], navigationDecisions?: Row[]) {
  let selected = [...rows];
  const orders: Order[] = [];
  let upserted: Row | undefined;
  const materialize = () => [...selected].sort((left, right) => {
    for (const order of orders) {
      const comparison = String(left[order.key] ?? "").localeCompare(String(right[order.key] ?? ""), undefined, { numeric: true });
      if (comparison) return order.ascending ? comparison : -comparison;
    }
    return 0;
  });
  const result = (from = 0, to = 999) => Promise.resolve({ data: materialize().slice(from, to + 1), error: null });
  const builder = {
    select: () => builder,
    limit: () => builder,
    lte: (key: string, value: number) => { selected = selected.filter(row => Number(row[key]) <= value); return builder; },
    maybeSingle: () => result().then(({ data, error }) => ({ data: data[0] ?? null, error })),
    eq: (key: string, value: unknown) => {
      const [relation, field] = key.split(".");
      if (field) {
        selected = selected.map(row => {
          const child = row[relation] as Row | null;
          return { ...row, [relation]: child?.[field] === value ? child : null };
        });
      } else selected = selected.filter(row => row[key] === value);
      return builder;
    },
    is: (key: string, value: unknown) => { selected = selected.filter((row) => value === null ? row[key] == null : row[key] === value); return builder; },
    not: (key: string, operator: string, value: unknown) => { if (operator === "is" && value === null) selected = selected.filter((row) => row[key] != null); return builder; },
    in: (key: string, values: unknown[]) => { selected = selected.filter((row) => values.includes(row[key])); return builder; },
    order: (key: string, options?: { ascending?: boolean }) => { orders.push({ key, ascending: options?.ascending !== false }); return builder; },
    range: (from: number, to: number) => result(from, to),
    upsert: (value: Row) => {
      upserted = value;
      if (navigationDecisions && !navigationDecisions.some((row) => row.user_id === value.user_id && row.course_id === value.course_id && row.policy_version === value.policy_version && row.input_hash === value.input_hash)) {
        navigationDecisions.push({ ...value, id: `decision-${navigationDecisions.length + 1}`, decided_at: "2026-09-05T00:00:00.000Z" });
      }
      return builder;
    },
    single: () => result().then(({ data, error }) => ({ data: data[0] ?? null, error })),
    then: <TResult1 = { data: Row[] | null; error: null }, TResult2 = never>(onfulfilled?: ((value: { data: Row[] | null; error: null }) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null) => Promise.resolve({ data: upserted ? null : materialize(), error: null }).then(onfulfilled, onrejected)
  };
  return builder;
}

function responseRecorder() {
  let statusCode = 0;
  let body: unknown;
  const response = {
    status(code: number) { statusCode = code; return response; },
    json(value: unknown) { body = value; return response; },
    setHeader: vi.fn()
  } as unknown as VercelResponse;
  return { response, statusCode: () => statusCode, body: () => body };
}

function clients(tableRows: Record<string, Row[]>,rpc?:(name:string,args:Row)=>ReturnType<typeof query>) {
  tableRows.courses ??= [{ id:"course", title:"测试课程", course_type:"standard" }];
  tableRows.personal_course_route_versions = [{ id: 'version-1', user_id: 'learner', course_id: 'course', route_id: 'route', version_number: 1, source: 'initial', include_node_ids: [], exclude_node_ids: [], snapshot: {}, structure_fingerprint: 'fixture', created_at: '2026-10-02' }];
  const active = tableRows.personal_course_route_versions[0];
  tableRows.personal_course_routes = [{ user_id: active.user_id, course_id: active.course_id, active_version_id: active.id, version: active }];
  const navigationDecisions: Row[] = [];
  const userClient = { from: (table: string) => query((tableRows[table] ?? []).map(row => table === "knowledge_nodes" ? { status: "active", ...row } : row)) };
  const serverClient = { rpc, from: (table: string) => query(table === "navigation_decisions" ? navigationDecisions : (tableRows[table] ?? []), navigationDecisions) };
  createUserSupabase.mockResolvedValue({ client: userClient, user: { id: "learner" }, token: "bearer" });
  createServerSupabase.mockReturnValue(serverClient);
  return { userClient,navigationDecisions };
}

describe("Navigation authority pagination", () => {
  beforeEach(() => {
    createUserSupabase.mockReset();
    createServerSupabase.mockReset();
    requirePublishedCourse.mockReset();
    requirePublishedCourse.mockResolvedValue({ id: "course", lifecycle: "published" });
  });

  it("reads through the third PostgREST page without dropping rows", async () => {
    const source = Array.from({ length: 1_201 }, (_, index) => ({ id: `row-${String(index).padStart(4, "0")}` }));
    const range = vi.fn((from: number, to: number) => Promise.resolve({ data: source.slice(from, to + 1), error: null }));
    const rows = await fetchAllNavigationRows({ range }, "Navigation pagination regression");
    expect(rows).toHaveLength(1_201);
    expect(rows[rows.length - 1]).toEqual({ id: "row-1200" });
    expect(range.mock.calls).toEqual([[0, 499], [500, 999], [1000, 1499]]);
  });

  it("chunks unbounded in-filters before paginating each scoped query", async () => {
    const chunkSizes: number[] = [];
    const rows = await fetchNavigationRowsByChunks(Array.from({ length: 251 }, (_, index) => `id-${index}`), (chunk) => {
      chunkSizes.push(chunk.length);
      return { range: (from: number, to: number) => Promise.resolve({ data: chunk.map((id) => ({ id })).slice(from, to + 1), error: null }) };
    }, "Navigation chunk regression");
    expect(rows).toHaveLength(251);
    expect(chunkSizes).toEqual([100, 100, 51]);
  });

  it("also bounds encoded URL length while preserving long and special-character IDs", async () => {
    const values = Array.from({ length: 12 }, (_, index) => `${String(index).padStart(2, "0")}-${"课程/节点 ?&=".repeat(20)}`);
    const input = [...values].reverse().concat(values[3]);
    const chunks: string[][] = [];
    const rows = await fetchNavigationRowsByChunks(input, (chunk) => {
      chunks.push([...chunk]);
      return { range: (from: number, to: number) => Promise.resolve({ data: chunk.map((id) => ({ id })).slice(from, to + 1), error: null }) };
    }, "Navigation encoded-length regression");
    expect(rows.map((row) => row.id)).toEqual([...values].sort());
    expect(chunks.flat()).toEqual([...values].sort());
    expect(chunks.every((chunk) => chunk.length <= 100)).toBe(true);
    expect(chunks.every((chunk) => chunk.length === 1 || chunk.reduce((total, id) => total + encodeURIComponent(id).length + 3, 0) <= 4_000)).toBe(true);
  });

  it("keeps the unacquired hard root from page three as a valid route start", async () => {
    const sourceIds = Array.from({ length: 1_201 }, (_, index) => `source-${String(index).padStart(4, "0")}`);
    const nodeIds = [...sourceIds, "target"];
    const tableRows: Record<string, Row[]> = {
      curriculum_coverages: nodeIds.map((nodeId, index) => ({ id: `coverage-${index}`, course_id: "course", lesson_id: "lesson", node_id: nodeId, display_order: index })),
      curriculum_lessons: [{ id: "lesson", course_id: "course", display_order: 0 }],
      course_target_knowledge: [{ course_id: "course", knowledge_id: "target", required: true }],
      micro_learning_paths: [], course_assignments: [], assignment_coverages: [], materials: [], material_knowledge_coverages: [], performance_results: [], user_micro_path_progress: [],
      knowledge_nodes: nodeIds.map((id) => ({ id, current_revision_id: `revision-${id}` })),
      knowledge_node_revisions: nodeIds.map((id) => ({ id: `revision-${id}`, title: id })),
      knowledge_edges: sourceIds.map((source, index) => ({ id: `edge-${String(index).padStart(4, "0")}`, source_node_id: source, target_node_id: "target", relation: "prerequisite", prerequisite_strength: "hard", lifecycle_status: "active" })),
      user_knowledge_states: sourceIds.slice(0, 1_200).map((nodeId) => ({ user_id: "learner", node_id: nodeId, status: "mastered" }))
    };
    const { userClient } = clients(tableRows);
    const request = { method: "GET", query: { courseId: "course" }, headers: { ...releaseHeaders(), authorization: "Bearer valid" } } as unknown as VercelRequest;
    const first = responseRecorder();
    await handler(request, first.response);
    const second = responseRecorder();
    await handler(request, second.response);
    expect(first.statusCode()).toBe(200);
    expect(JSON.stringify(first.body())).toContain("source-1200");
    expect(second.statusCode()).toBe(200);
    expect(requirePublishedCourse).toHaveBeenCalledWith(userClient, "course");
  });

  it.each(["hard", "soft"])("keeps the %s course condition when a learned target has new practice", async strength => {
    const ids = ["source", "target"];
    const tables: Record<string, Row[]> = {
      curriculum_coverages: ids.map((node_id,display_order)=>({course_id:"course",node_id,display_order})),
      knowledge_nodes: ids.map(id=>({id,current_revision_id:id+"-revision"})),
      knowledge_node_revisions: ids.map(id=>({id:id+"-revision",title:id+" title"})),
      knowledge_edges:[{id:"instruction",source_node_id:"source",target_node_id:"target",
        prerequisite_strength:strength,relation:"prerequisite",lifecycle_status:"active"}],
      user_knowledge_states:[{user_id:"learner",node_id:"target",status:"learned"}],
      course_assignments:[{id:"new-task",course_id:"course",display_order:0}],
      assignment_coverages:[{id:"link",course_id:"course",assignment_id:"new-task",node_id:"target",required:true}],
    };
    clients(tables);
    const read = async () => {
      const recorder=responseRecorder();
      await handler({method:"GET",query:{courseId:"course"},headers: { ...releaseHeaders(), authorization:"Bearer valid"}} as unknown as VercelRequest,recorder.response);
      expect(recorder.statusCode()).toBe(200);
      return recorder.body() as {path:Row[];nextAction:Row};
    };
    const before=await read();
    const target=before.path.find(row=>row.nodeId==="target");
    if(process.env.EDUFLOW_PLAN_C_PREVIEW && strength==="hard") {
      expect(target).toMatchObject({state:"blocked",blockedBy:["source title"]});
      expect(before.nextAction.resourceId).not.toBe("new-task");
    } else expect(target?.blockedBy).toEqual([]);
    tables.user_knowledge_states.push({user_id:"learner",node_id:"source",status:"learned"});
    if(process.env.EDUFLOW_PLAN_C_PREVIEW && strength==="hard"){
      const unassigned=await read();
      expect(unassigned.path.find(row=>row.nodeId==="target")?.blockedBy).toEqual(["source title"]);
    }
    tables.course_target_knowledge=[{course_id:"course",knowledge_id:"source",required:true}];
    const after=await read();
    expect(after.path.find(row=>row.nodeId==="target")?.blockedBy).toEqual([]);
    if(process.env.EDUFLOW_PLAN_C_PREVIEW)
      expect(after.nextAction).toMatchObject({kind:"practice",nodeId:"target",resourceId:"new-task"});
  });

  it("surfaces the first segment's real Assignment before a later Micro", async () => {
    const tableRows: Record<string, Row[]> = {
      curriculum_coverages: [
        { id: "coverage-r10", course_id: "course", lesson_id: "lesson", node_id: "R10", display_order: 0 },
        { id: "coverage-next", course_id: "course", lesson_id: "lesson", node_id: "NEXT", display_order: 1 }
      ],
      curriculum_lessons: [{ id: "lesson", course_id: "course", display_order: 0 }],
      course_target_knowledge: [{ course_id: "course", knowledge_id: "NEXT", required: true }],
      micro_learning_paths: [
        { id: "micro-r10", knowledge_id: "R10", course_id: "course", required: true, status: "published", mode: "learn" },
        { id: "micro-next", knowledge_id: "NEXT", course_id: "course", required: true, status: "published", mode: "learn" }
      ],
      user_micro_path_progress: [{ user_id: "learner", path_id: "micro-r10", status: "completed" }],
      materials: [], material_knowledge_coverages: [], knowledge_edges: [],
      knowledge_nodes: [{ id: "R10", current_revision_id: "revision-r10" }, { id: "NEXT", current_revision_id: "revision-next" }],
      knowledge_node_revisions: [{ id: "revision-r10", title: "ReAct" }, { id: "revision-next", title: "Next" }],
      user_knowledge_states: [{ user_id: "learner", node_id: "R10", status: "learned" }],
      course_assignments: [{ id: "task-r10", course_id: "course", display_order: 0 }],
      assignment_coverages: [{ id: "coverage-task", course_id: "course", assignment_id: "task-r10", node_id: "R10", required: true }],
      performance_results: []
    };
    const {navigationDecisions}=clients(tableRows);
    const summary=responseRecorder();
    await handler({method:"GET",query:{courseId:"course",view:"summary"},headers: { ...releaseHeaders(), authorization:"Bearer valid"}} as unknown as VercelRequest,summary.response);
    expect(summary.statusCode()).toBe(200);
    expect(summary.body()).not.toHaveProperty("decisionId");
    tableRows.curriculum_chapters=[{id:"ch",course_id:"course",title:"Chapter",display_order:1}];
    tableRows.curriculum_lessons[0].chapter_id="ch";
    for(const chapterId of ["ch","missing"]){
      const result=responseRecorder();
      await handler({method:"GET",query:{courseId:"course",view:"summary",chapterId},headers: { ...releaseHeaders(), authorization:"Bearer valid"}} as unknown as VercelRequest,result.response);
      if(process.env.EDUFLOW_PLAN_C_PREVIEW && chapterId==="ch"){
        expect(result.statusCode()).toBe(200);
        expect(result.body()).toMatchObject({title:"Chapter",courseStatus:(summary.body() as {courseStatus:unknown}).courseStatus});
      }else expect(result.statusCode()).toBe(404);
      expect(result.body()).not.toHaveProperty("decisionId");
    }
    expect(navigationDecisions).toHaveLength(0);
    const recorder = responseRecorder();
    await handler({ method: "GET", query: { courseId: "course" }, headers: { ...releaseHeaders(), authorization: "Bearer valid" } } as unknown as VercelRequest, recorder.response);
    expect(recorder.statusCode()).toBe(200);
    expect(navigationDecisions).toHaveLength(1);
    expect(recorder.body()).toMatchObject(summary.body() as object);
    expect(recorder.body()).toMatchObject({
      nextAction: { kind: "practice", nodeId: "R10", resourceKind: "assignment", resourceId: "task-r10", reasonCode: "complete_required_assignment" },
      nextActionSource: process.env.EDUFLOW_PLAN_C_PREVIEW ? "navigation" : "first_segment"
    });
  });

  it("requires a matching result for the learner's current course attempt despite equal timestamps", async () => {
    const evaluatedAt = "2026-09-05T00:00:00.000Z";
    const tableRows: Record<string, Row[]> = {
      curriculum_coverages: [{ id: "coverage", course_id: "course", lesson_id: "lesson", node_id: "target", display_order: 0 }],
      curriculum_lessons: [{ id: "lesson", course_id: "course", display_order: 0 }],
      course_target_knowledge: [{ course_id: "course", knowledge_id: "target", required: true }],
      micro_learning_paths: [], materials: [], material_knowledge_coverages: [], user_micro_path_progress: [], knowledge_edges: [],
      knowledge_nodes: [{ id: "target", current_revision_id: "revision-target" }],
      knowledge_node_revisions: [{ id: "revision-target", title: "Target" }],
      user_knowledge_states: [{ user_id: "learner", node_id: "target", status: "learned" }],
      course_assignments: [{ id: "practice", course_id: "course", display_order: 0 }],
      assignment_coverages: [{ id: "assignment-coverage", course_id: "course", assignment_id: "practice", node_id: "target", required: true }],
      performance_results: [
        { id: "z-result", user_id: "learner", course_id: "course", assignment_id: "practice", outcome: "passed", evaluated_at: evaluatedAt, version: 1 },
        { id: "a-result", user_id: "learner", course_id: "course", assignment_id: "practice", outcome: "failed", evaluated_at: evaluatedAt, version: 1 },
        { id: "zz-other-user", user_id: "other", course_id: "course", assignment_id: "practice", outcome: "failed", evaluated_at: evaluatedAt, version: 1 },
        { id: "zz-other-course", user_id: "learner", course_id: "other", assignment_id: "practice", outcome: "failed", evaluated_at: evaluatedAt, version: 1 }
      ]
    };
    const rpc=vi.fn((name:string,args:Row)=>{
      expect(args).toEqual({p_actor:"learner",p_courses:["course"]});
      if(name==="platform_course_editions")return query([]);
      if(name==="issued_platform_micro")return query([{course_id:"course",course_revision:"v1",point_id:"target",binding:"legacy"}]);
      if(name==="learner_practice_facts")return query(tableRows.practiceFacts??[]);
      throw Error(name);
    });
    clients(tableRows,rpc);
    async function read(){
      const recorder=responseRecorder();
      await handler({ method: "GET", query: { courseId: "course" }, headers: { ...releaseHeaders(), authorization: "Bearer valid" } } as unknown as VercelRequest, recorder.response);
      expect(recorder.statusCode()).toBe(200);
      return recorder.body();
    }
    // Unattached results, including the highest id at this instant, cannot finish a task.
    expect(await read()).toMatchObject({nextAction:{kind:"practice",resourceId:"practice"}});
    tableRows.courses=[{...tableRows.courses[0],revision:"v1",lifecycle:"published",class_scoped:false}];
    Object.assign(tableRows.course_assignments[0],{completion_criterion:"accepted",title:"Exercise",acceptance_criteria:["Original"]});
    const scoped={user_id:"learner",course_id:"course",assignment_id:"practice"};
    tableRows.learning_attempts=[{...scoped,id:"previous",attempt_number:1},{...scoped,id:"current",attempt_number:2}];
    const [old,first]=tableRows.performance_results;
    old.attempt_id="previous";
    first.attempt_id="current";
    tableRows.user_assignment_states=[{...scoped,status:"accepted",updated_at:evaluatedAt}];
    const fact={course_id:"course",assignment_id:"practice",revision:"v1",task_term:"accepted",attempt_term:"accepted",
      matched:true,attempt_present:true,state_status:"accepted",state_updated_at:evaluatedAt,submitted_at:evaluatedAt,reviewed_at:evaluatedAt};
    // Even an accepted state needs the matching current result from the scoped reader.
    tableRows.practiceFacts=[{...fact,result_outcome:first.outcome}];
    expect(await read()).toMatchObject({nextAction:{kind:"remediation",reasonCode:"course_waiting"}});
    const current={...first,id:"0-current",outcome:"passed",version:2};
    tableRows.performance_results.push(current);
    tableRows.practiceFacts=[{...fact,result_outcome:current.outcome}];
    expect(await read()).toMatchObject({ nextAction: { kind: "next", reasonCode: "course_route_complete" } });
    expect(rpc).toHaveBeenCalledWith("learner_practice_facts",{p_actor:"learner",p_courses:["course"]});
  });
});
