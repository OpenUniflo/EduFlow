import { releaseHeaders } from "../../api/_lib/http.js";
import { coursePositions } from "../../src/features/learning/state/pointProgress";
import { classPointProgress } from "../../api/_lib/classPointProgress";
import { platformTasks } from "../../api/_lib/platformTasks";
import type { VercelRequest } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createUserSupabase = vi.hoisted(() => vi.fn());
const createServerSupabase = vi.hoisted(() => vi.fn());
vi.mock("../../api/_lib/supabase.js", () => ({ createUserSupabase, createServerSupabase }));

import { emptyPointMicro, preview, publishedPoint, queryResult, resolvePoint, responseRecorder } from "../fixtures/plan-c/publication";
import classwork from "../../api/_handlers/classwork";
import courses from "../../api/_handlers/courses";
import handler from "../../api/_handlers/course-authoring";

type Row = Record<string, unknown>;

const state = { courseId: "course", schemaVersion: 2, microPathsEdited: false,
  addedKnowledgeCandidates: [], addedDependencies: [], removedDependencyIds: [], learningNotes: {},
  pointReferences: {knowledge:{title:"Shared lesson", description:"Learn a skill.",revisionId:"revision-1",supplement:""}}
};
const previewRuntime = {
  course: { id: "course", title: "Course", description: "Draft", lifecycle: "draft", targetOutcome: undefined },
  chapters: [{ id: "chapter", title:"First",order:1 }],
  lessons: [{ id: "lesson", chapterId:"chapter",order:1 }],
  curriculumCoverages: [], assignments: [], assignmentCoverages: [], assignmentDependencies: [],
  materials: [], materialKnowledgeCoverages: [], curriculumSequences: []
};

function serverFor(draftRow: Row | null, publish = vi.fn(), actor="teacher", owner:string|null="teacher", imported:Row[]=[], lifecycle="draft") {
  const writes = vi.fn();
  const course = {id:"course",author_user_id:owner,course_type:"standard",class_scoped:false,lifecycle};
  const draft=draftRow?{course_id:"course",author_user_id:owner,revision:1,...draftRow}:null;
  const db = {
    writes,
    rpc(name: string, args: Row) {
      if(name==="course_authoring_scope") {
        expect(args).toEqual({p_actor:actor,p_course:"course"});
        const visible=(!owner || owner===actor) && (!draft || draft.author_user_id===actor);
        return queryResult(visible?[{...course,course_id:course.id,draft_revision:draft?.revision??0}]:[]);
      }
      if(name==="course_draft_edition"){
        expect(args).toEqual({p_actor:actor,p_course:"course"});
        return queryResult([]);
      }
      if(name==="class_text_access" || name==="platform_course_editions")return queryResult([]);
      if(name==="save_course_draft") {
        expect(args).toEqual({p_actor:actor,p_course:"course",p_expected:draft?.revision??0,p_change:expect.any(Object)});
        writes(args);
        return {data:{revision:(draft?.revision??0)+1,updatedAt:"2026-08-25T00:00:00.000Z"},error:null};
      }
      if(name === "preview_owned_course_readiness") {
        expect(args).toEqual({p_course:"course",p_revision:1,p_actor:actor});
        return queryResult([{node_id:"knowledge",id:"criterion",version:1,title:"Goal",teaching:true,independent_check:true,work:[]}]);
      }
      if(name === "reusable_point_revisions") return resolvePoint(actor,"knowledge",args);
      if(name === "course_release_micro") return emptyPointMicro(actor,"course",1,"knowledge",args);
      if(name !== (preview ? "publish_platform_tasks" : "publish_owned_course_draft")) throw Error("Unexpected RPC " + name);
      return publish(name, args);
    },
    from(table: string) {
      if(table === "courses") return queryResult([course]);
      if(table === "course_assignments")return queryResult(imported);
      if(table === "profiles") return queryResult([{id:actor,role:actor==="teacher"?"teacher":"admin"}]);
      if(table === "knowledge_nodes") return queryResult([publishedPoint("knowledge")]);
      if(table === "knowledge_edges" || table === "micro_learning_paths") return queryResult([]);
      if(table !== "course_authoring_drafts") throw Error("Unexpected table " + table);
      return queryResult(draft?[draft]:[]);
    }
  };
  createUserSupabase.mockResolvedValue({user:{id:actor},client:db});
  return db;
}

async function publishReviewed(rpc: ReturnType<typeof vi.fn>) {
  let readinessDigest;
  if (preview) {
    const report=responseRecorder();
    await courses({method:"GET",query:{readinessCourseId:"course",draft:"1"},headers: releaseHeaders()} as unknown as VercelRequest,report.response);
    expect(report.statusCode()).toBe(200);
    expect(report.body()).toMatchObject({releaseReviewed:true,gaps:[],total:1});
    readinessDigest=(report.body() as {digest:string}).digest;
    expect(readinessDigest).toMatch(/^[0-9a-f]{64}$/);
    const stale=responseRecorder();
    await handler({method:"POST",query:{courseId:"course"},headers: releaseHeaders(),body:{expectedRevision:1,readinessDigest:"old"}} as unknown as VercelRequest,stale.response);
    expect(stale.statusCode()).toBe(409);
    expect(stale.body()).toMatchObject({error:{code:"course_resource_gaps"}});
    expect(rpc).not.toHaveBeenCalled();
  }
  const recorder = responseRecorder();
  await handler({method:"POST",query:{courseId:"course"},headers: releaseHeaders(),body:{expectedRevision:1,readinessDigest}} as unknown as VercelRequest,recorder.response);
  expect(recorder.statusCode()).toBe(200);
  expect(recorder.body()).toEqual({published:true,revision:"published-1"});
  expect(rpc).toHaveBeenCalledOnce();
  const identity={p_course_id:"course",p_expected_revision:1};
  if(preview) {
    expect(rpc).toHaveBeenCalledWith("publish_platform_tasks",{...identity,p_actor:"teacher",p_tasks:[],p_review_tasks:[],
      p_map:expect.objectContaining({chapters:[expect.objectContaining({nodes:[expect.objectContaining({
        id:"knowledge",revisionId:"revision-1",content:"Learn a skill."
      })]})]})});
  } else expect(rpc).toHaveBeenCalledWith("publish_owned_course_draft",{...identity,p_actor:"teacher"});
}

describe("course authoring lifecycle validation", () => {
  beforeEach(() => {
    createUserSupabase.mockReset();
    createServerSupabase.mockReset();

  });

  it("pins new practice criteria on save and preserves stricter terms on an older client resave", async () => {
    const pointPlacement = {nodeId:"p",required:true};
    const task = {id:"a",title:"Exercise",mode:"instruction" as const,pointPlacement};
    const runtime = {...previewRuntime,curriculumCoverages:[{nodeId:"p"}],assignments:[task]};
    const draft = {...state,pointReferences:{},assignments:[task]};
    const date = "2026-01-01T00:00:00Z";
    for (const prior of [undefined,"accepted","submitted"] as const) {
      const saved = prior ? {...runtime, assignments:[{...task,completionCriterion:prior}]} : undefined;
      const server = serverFor(saved ? {payload:{previewRuntime:saved}} : null);
      createServerSupabase.mockReturnValue(server);
      const recorder = responseRecorder();
      await handler({method:"PUT",query:{courseId:"course"},headers: releaseHeaders(),body:{
        state:draft,previewRuntime:runtime,expectedRevision:saved ? 1 : 0,
      }} as unknown as VercelRequest,recorder.response);
      expect(recorder.statusCode()).toBe(200);
      const payload = server.writes.mock.calls[0][0].p_change;
      if (!preview) {
        expect(payload.previewRuntime).toEqual(runtime);
        expect(payload.state).toEqual(draft);
        continue;
      }
      const expected = prior ?? "submitted";
      for (const copy of [payload.state,payload.previewRuntime]) {
        expect(copy.assignments[0].completionCriterion).toBe(expected);
      }
      const assignments = platformTasks(payload.previewRuntime);
      for (const status of ["submitted","accepted","needs_revision"] as const) {
        const done = status==="accepted" || (status==="submitted" && expected==="submitted");
        const reviewed = status==="submitted" ? undefined : date;
        const progress = coursePositions({ids:["p"],assignments,knowledge:new Map(),edges:[],coverages:[],micro:new Map(),
          taskFacts:{a:{submittedAt:date,acceptedAt:reviewed}},statuses:new Map([["a",status]])});
        expect(progress.completed.has("p")).toBe(done);
        const nodes = [{id:"p",title:"Sample",content:"",materials:[],tasks:[{
          id:"a",title:"Exercise",required:true,practiceOnly:true,completionCriterion:payload.state.assignments[0].completionCriterion,
        }]}];
        for (const classId of ["one","two"]) {
          const group = classPointProgress("student",{classId,id:classId,courseId:"course",courseTitle:"Sample",
            className:classId,revision:1,publishedAt:date},
            {title:"Sample",chapters:[{id:"ch",title:"Chapter",nodes}],relations:[]},
            [{id:"issued",taskId:"a",publishedAt:date,revision:1,
              latest:{status,created_at:date,reviewed_at:reviewed??null,withdrawn_at:null}}],1,new Set());
          expect(group.learned.includes("p")).toBe(done);
        }
      }
    }
    expect(task).not.toHaveProperty("completionCriterion");
  });

  it("distinguishes an imported assignment from a new task on a first author save",async()=>{
    const assignments=[{id:"prior",title:"Renamed"},{id:"known"},{id:"new"}];
    const server=serverFor(null,vi.fn(),"teacher","teacher",[
      {course_id:"course",id:"prior",completion_criterion:null},
      {course_id:"course",id:"known",completion_criterion:"accepted"},
      {course_id:"another",id:"new",completion_criterion:"accepted"},
    ]);
    createServerSupabase.mockReturnValue(server);
    const recorder=responseRecorder();
    await handler({method:"PUT",query:{courseId:"course"},headers: releaseHeaders(),body:{
      state:{...state,pointReferences:{},assignments},previewRuntime:{...previewRuntime,assignments},expectedRevision:0,
    }} as unknown as VercelRequest,recorder.response);
    expect(recorder.statusCode()).toBe(200);
    const payload=server.writes.mock.calls[0][0].p_change;
    const expected=preview?[assignments[0],{...assignments[1],completionCriterion:"accepted"},
      {...assignments[2],completionCriterion:"submitted"}]:assignments;
    for(const part of [payload.state,payload.previewRuntime])expect(part.assignments).toEqual(expected);
  });

  it("checks the administrator against ownership before accepting a draft", async () => {
    for(const [owner,writer,status] of [
      ["teacher",null,404],[null,"teacher",404],[null,null,200],[null,"admin-user",200],
    ] as const) {
      const publish=vi.fn();
      const server=serverFor(writer?{author_user_id:writer,payload:{state:{...state,pointReferences:{}},previewRuntime}}:null,publish,
        "admin-user",owner,[],owner?"draft":"published");
      createServerSupabase.mockReturnValue(server);
      const recorder=responseRecorder();
      await handler({method:"PUT",query:{courseId:"course"},headers: releaseHeaders(),body:{
        state:{...state,pointReferences:{}},previewRuntime,expectedRevision:writer?1:0,
      }} as unknown as VercelRequest,recorder.response);
      expect(recorder.statusCode()).toBe(status);
      expect(server.writes).toHaveBeenCalledTimes(status===200?1:0);
      if(status===404) {
        expect(recorder.body()).toMatchObject({error:{code:"course_not_found"}});
        for(const method of ["GET","POST"]) {
          const read=responseRecorder();
          await handler({method,query:{courseId:"course"},headers: releaseHeaders(),body:{expectedRevision:1}} as unknown as VercelRequest,read.response);
          expect(read.statusCode()).toBe(404);
          expect(read.body()).toMatchObject({error:{code:"course_not_found"}});
        }
        expect(publish).not.toHaveBeenCalled();
      }
    }
  });

  it("saves an incomplete Draft without targetOutcome or a Knowledge route", async () => {
    createServerSupabase.mockReturnValue(serverFor(null));
    const recorder = responseRecorder();

    await handler({ method: "PUT", query: { courseId: "course" }, headers: releaseHeaders(), body: { state: {...state,pointReferences:{}}, previewRuntime, expectedRevision: 0 } } as unknown as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(200);
    expect(recorder.body()).toMatchObject({ revision: 1 });
  });

  it("blocks publishing a saved Draft without a minimum Knowledge route", async () => {
    const rpc = vi.fn();
    createServerSupabase.mockReturnValue(serverFor({ payload: { state, previewRuntime } }, rpc));
    const recorder = responseRecorder();

    await handler({ method: "POST", query: { courseId: "course" }, headers: releaseHeaders(), body: { expectedRevision: 1 } } as unknown as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(422);
    expect(recorder.body()).toMatchObject({ error: { code: "course_learning_route_required" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects one saved draft with duplicate lesson order across chapters in both class and platform preflight", async () => {
    vi.stubEnv("EDUFLOW_PLAN_C_PREVIEW", "local");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("VITE_SUPABASE_URL", "http://127.0.0.1:54321");
    try {
      const runtime = {
        ...previewRuntime,
        chapters: [...previewRuntime.chapters, { id: "second", title: "Second", order: 2 }],
        lessons: [...previewRuntime.lessons, { id: "next", chapterId: "second", order: 1 }],
        curriculumCoverages: [
          { id: "first-position", lessonId: "lesson", nodeId: "knowledge", role: "introduce", order: 0 },
          { id: "second-position", lessonId: "next", nodeId: "knowledge", role: "reinforce", order: 1 },
        ],
      };
      const db = serverFor({ payload: { state, previewRuntime: runtime } });
      const rpc = vi.spyOn(db, "rpc");
      createServerSupabase.mockReturnValue(db);
      for (const [preflight, query] of [
        [classwork, { action: "preview", course: "course" }],
        [courses, { readinessCourseId: "course", draft: "1" }],
      ] as const) {
        const report = responseRecorder();
        await preflight({ method: "GET", query, headers: releaseHeaders() } as unknown as VercelRequest, report.response);
        expect(report.statusCode()).toBe(422);
        expect(report.body()).toMatchObject({ error: { code: "invalid_positions" } });
      }
      expect(rpc).not.toHaveBeenCalledWith("preview_owned_course_readiness", expect.anything());
      expect(db.writes).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows a route-only saved Draft without targetOutcome to reach the transactional publish RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ revision: "published-1" }], error: null });
    const routeOnlyPreview = { ...previewRuntime, curriculumCoverages: [{ id: "coverage", lessonId: "lesson", nodeId: "knowledge", role: "introduce", order: 0 }] };
    createServerSupabase.mockReturnValue(serverFor({ payload: { state, previewRuntime: routeOnlyPreview } }, rpc));
    await publishReviewed(rpc);
  });

  it("preserves publishing behavior when targetOutcome is present", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ revision: "published-1" }], error: null });
    const routeOnlyPreview = { ...previewRuntime, course: { ...previewRuntime.course, targetOutcome: "Optional authoring metadata" }, curriculumCoverages: [{ id: "coverage", lessonId: "lesson", nodeId: "knowledge", role: "introduce", order: 0 }] };
    createServerSupabase.mockReturnValue(serverFor({ payload: { state, previewRuntime: routeOnlyPreview } }, rpc));
    await publishReviewed(rpc);
  });
});
