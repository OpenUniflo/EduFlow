import { releaseHeaders } from "../../api/_lib/http.js";
import type { VercelRequest } from "@vercel/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createUserSupabase = vi.hoisted(() => vi.fn());
const createOptionalUserSupabase = vi.hoisted(() => vi.fn());
const createServerSupabase = vi.hoisted(() => vi.fn());
const serverRpc = vi.hoisted(() => vi.fn());
vi.mock("../../api/_lib/supabase.js", () => ({ createUserSupabase, createOptionalUserSupabase, createServerSupabase }));

import { emptyPointMicro, publishedPoint, preview, queryResult, responseRecorder, resolvePoint } from "../fixtures/plan-c/publication";
import handler from "../../api/_handlers/courses";

type Row = Record<string, unknown>;

const tableRows: Record<string, Row[]> = {
  profiles: [{ id: "learner", role: "student" }],
  courses: [
    { id: "route-only-course", course_type:"standard", title: "Route-only Course", description: "A valid Course without optional assets", generation_status: "ready", lifecycle: "published", revision: "route-only-v1" },
    { id: "empty-draft", course_type:"standard", title: "Empty Draft", description: "A legitimate authoring container", generation_status: "draft", lifecycle: "draft", revision: "draft-1", target_outcome: null }
  ],
  course_curricula: [
    { course_id: "route-only-course", id: "route-only-curriculum", generation_mode: "manual" },
    { course_id: "empty-draft", id: "empty-draft-curriculum", generation_mode: "manual" }
  ],
  curriculum_chapters: [
    { course_id: "route-only-course", id: "route-only-chapter", title: "Route", description: "Route chapter", display_order: 0, color: "#6078db", outcome: "Understand the route" },
    { course_id: "empty-draft", id: "empty-draft-chapter", title: "Draft", description: "Draft chapter", display_order: 0, color: "#6078db", outcome: "" }
  ],
  curriculum_lessons: [
    { course_id: "route-only-course", id: "route-only-lesson", chapter_id: "route-only-chapter", title: "Route lesson", display_order: 0 },
    { course_id: "empty-draft", id: "empty-draft-lesson", chapter_id: "empty-draft-chapter", title: "Draft lesson", display_order: 0 }
  ],
  curriculum_coverages: [{ course_id: "route-only-course", id: "route-only-coverage", lesson_id: "route-only-lesson", node_id: "route-knowledge", role: "introduce", display_order: 0 }],
  knowledge_nodes: [publishedPoint("route-knowledge")],
  curriculum_sequences: [],
  course_assignments: [],
  assignment_coverages: [],
  assignment_dependencies: [],
  chapter_outcomes: [],
  assignment_outcome_compositions: [],
  final_projects: [],
  final_project_outcome_compositions: [],
  materials: [],
  material_segments: [],
  material_knowledge_coverages: []
  ,course_target_knowledge: [],
  knowledge_edges: [],
  assistant_messages: [],
  assistant_sessions: []
};

describe("GET /api/courses", () => {
  const createSignedUrl = vi.fn();
  let initialCatalog=false;

  beforeEach(() => {
    tableRows.profiles[0].role = "student";
    initialCatalog=false;
    createUserSupabase.mockReset();
    createUserSupabase.mockResolvedValue({
      client: {
        from: (table: string) => queryResult(tableRows[table] ?? []),
        storage: { from: () => ({ createSignedUrl }) }
      },
      user: { id: "learner" },
      token: "token"
    });
    createOptionalUserSupabase.mockReset();
    createOptionalUserSupabase.mockImplementation((request) => createUserSupabase(request));
    createServerSupabase.mockReset();
    serverRpc.mockReset();
    serverRpc.mockImplementation((name: string, args: Row) => {
      if(name==="course_authoring_scope") {
        expect(args.p_actor).toBe("learner");
        return queryResult(tableRows.courses.filter(row=>row.id===args.p_course)
          .map(row=>({...row,course_id:row.id,draft_revision:0})));
      }
      if (name === "persisted_release_source") {
        expect(args).toEqual({ p_actor: "learner", p_course: expect.stringMatching(/^(route-only-course|empty-draft)$/) });
        const content = Object.fromEntries(Object.entries(tableRows).filter(([key]) => key !== "profiles")
          .map(([key, rows]) => [key, key === "courses" ? rows.find(row=>row.id===args.p_course) : rows.filter(row=>row.course_id===args.p_course)]));
        return { data: {stamp: "frozen-source", map: null, initial:initialCatalog, content}, error: null };
      }
      if (name === "reusable_point_revisions") return resolvePoint("learner","route-knowledge",args);
      if (name === "course_release_micro") return emptyPointMicro("learner","route-only-course",0,"route-knowledge",args);
      if (name === "publish_persisted_edition") {
        expect(args).toEqual({p_actor:"learner",p_course:"route-only-course",p_stamp:"frozen-source",
          p_tasks:[],p_map:expect.objectContaining({chapters:[expect.objectContaining({nodes:[expect.objectContaining({id:"route-knowledge",revisionId:"revision-1"})]})]})});
        return {data:"published-2",error:null};
      }
      if (name === "course_draft_edition" || name === "platform_course_editions") return queryResult([]);
      if (name === "course_assessment_readiness") return queryResult([{node_id:"route-knowledge",id:"criterion",version:1,title:"Goal",teaching:true,independent_check:true,work:[]}]);
      throw new Error("Unexpected RPC: " + name);
    });
    createSignedUrl.mockReset();
    createServerSupabase.mockReturnValue({ from: (table: string) => queryResult(tableRows[table] ?? []), rpc: serverRpc });
  });

  it("isolates incomplete preview courses without losing owner resume or disclosing private rows", async () => {
    vi.stubEnv("EDUFLOW_PLAN_C_PREVIEW", "local");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("VITE_SUPABASE_URL", "http://127.0.0.1:54321");
    const warning = vi.spyOn(console,"warn").mockImplementation(() => {});
    const broken = { id:"missing", title:"Unusable", lifecycle:"published", course_type:"standard" };
    tableRows.courses.push(broken, {...broken, id:"private-missing", course_type:"personal",
      owner_user_id:"learner", creation_brief_message_id:"resume-incomplete"});
    const get = async (query: Record<string,string>) => {
      const recorder = responseRecorder();
      await handler({method:"GET", query, headers: releaseHeaders()} as unknown as VercelRequest,recorder.response);
      return {status:recorder.statusCode(), body:recorder.body()};
    };
    try {
      const catalog = await get({});
      expect(catalog).toMatchObject({status:200,body:{courses:[{course:{id:"route-only-course"}}]}});
      expect(JSON.stringify(catalog)).not.toContain("Unusable");
      expect(serverRpc).toHaveBeenCalledWith("platform_course_editions",{
        p_actor:"learner",p_courses:["route-only-course","missing"],
      });
      expect(warning).toHaveBeenCalledWith("course_catalog_missing_curriculum",{courseId:"missing"});
      const invalid = {status:409, body:{error:{code:"course_structure_invalid"}}};
      expect(await get({id:"missing"})).toMatchObject(invalid);
      const probe=(id:string)=>get({id,view:"availability"});
      expect(await probe("missing")).toMatchObject({status:409,body:{error:{details:{availability:"invalid"}}}});
      expect(await probe("private-missing")).toMatchObject({status:404,body:{error:{code:"course_not_found"}}});
      expect(await probe("route-only-course")).toEqual({status:200,body:{available:true}});
      for(const [table,reason] of [["course_curricula","chapters"],["curriculum_chapters","lessons"],["curriculum_lessons","coverage"]]){
        tableRows[table].push({...tableRows[table][0],course_id:"missing"});
        expect(await get({})).toMatchObject({status:200,body:{courses:[{course:{id:"route-only-course"}}]}});
        expect(warning).toHaveBeenCalledWith("course_catalog_missing_"+reason,{courseId:"missing"});
        expect(await get({id:"missing"})).toMatchObject(invalid);
        const result=await probe("missing");
        expect(result).toMatchObject({status:409,body:{error:{details:{availability:"empty"}}}});
        expect(JSON.stringify(result)).not.toContain("Unusable");
      }
      const frozen={...tableRows.courses[0],revision:"pinned"};
      const content=Object.fromEntries(Object.entries(tableRows).map(([key,items])=>[
        key,key==="courses"?frozen:key==="curriculum_coverages"?[]:items.filter(row=>row.course_id===frozen.id),
      ]));
      serverRpc.mockImplementationOnce(()=>queryResult([{course_id:frozen.id,revision:frozen.revision,course_map:null,content}]));
      expect(await get({view:"private"})).toEqual({status:200,body:{courses:[],excluded:[frozen.id]}});
      expect(await get({creationBriefMessageId:"resume-incomplete"})).toMatchObject(invalid);
      createOptionalUserSupabase.mockResolvedValue({...await createUserSupabase(),user:null});
      expect(await get({id:"private-missing"})).toMatchObject({status:404});
      expect(await get({})).toMatchObject({status:200,body:{courses:[{course:{id:"route-only-course"}}]}});
    } finally {
      tableRows.courses.splice(-2);
      for(const table of ["course_curricula","curriculum_chapters","curriculum_lessons"])
        tableRows[table]=tableRows[table].filter(row=>row.course_id!=="missing");
      warning.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("hydrates managed PDF metadata without creating or returning a signed URL", async () => {
    tableRows.materials.push({ course_id: "route-only-course", id: "managed-pdf", lesson_id: "route-only-lesson", display_order: 0, title: "Managed PDF", material_type: "pdf", storage_path: "shared/route-only-course/managed.pdf", page_count: 2 });
    tableRows.material_segments.push(
      { course_id: "route-only-course", material_id: "managed-pdf", id: "page-1", display_order: 0, page: 1 },
      { course_id: "route-only-course", material_id: "managed-pdf", id: "page-2", display_order: 1, page: 2 }
    );
    const recorder = responseRecorder();

    await handler({ method: "GET", query: { id: "route-only-course" }, headers: releaseHeaders() } as unknown as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(200);
    expect((recorder.body() as { course: { materials: Array<{ source: Record<string, unknown> }> } }).course.materials[0].source).toEqual({ kind: "pdf", pageCount: 2 });
    expect(createSignedUrl).not.toHaveBeenCalled();
    tableRows.materials.pop();
    tableRows.material_segments.splice(-2);
  });

  it("maps a persisted route-only Course while every optional asset table is empty", async () => {
    const recorder = responseRecorder();
    await handler({ method: "GET", query: {}, headers: releaseHeaders() } as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(200);
    expect(recorder.body()).toEqual({
      courses: [expect.objectContaining({
        course: expect.objectContaining({ id: "route-only-course", generationStatus: "ready" }),
        curriculum: expect.objectContaining({ id: "route-only-curriculum" }),
        chapters: [expect.objectContaining({ id: "route-only-chapter" })],
        lessons: [expect.objectContaining({ id: "route-only-lesson" })],
        curriculumCoverages: [expect.objectContaining({ nodeId: "route-knowledge" })],
        assignments: [],
        assignmentCoverages: [],
        assignmentDependencies: [],
        chapterOutcomes: [],
        assignmentOutcomeCompositions: [],
        finalProjects: [],
        finalProjectOutcomeCompositions: [],
        materials: [],
        materialKnowledgeCoverages: []
      })]
    });
  });

  it("keeps Draft Courses hidden from students", async () => {
    const recorder = responseRecorder();
    await handler({ method: "GET", query: {}, headers: releaseHeaders() } as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(200);
    expect((recorder.body() as { courses: Array<{ course: { id: string } }> }).courses.map((runtime) => runtime.course.id)).toEqual(["route-only-course"]);
  });

  it("returns only Published Courses to an anonymous viewer", async () => {
    tableRows.courses.push({ id: "published-personal", title: "Private", description: "Owner-only after Publish", generation_status: "ready", lifecycle: "published", course_type: "personal", owner_user_id: "learner", revision: "personal-v1" });
    createOptionalUserSupabase.mockResolvedValueOnce({
      client: { from: (table: string) => queryResult(tableRows[table] ?? []), storage: { from: () => ({ createSignedUrl: vi.fn() }) } },
      user: null
    });
    const recorder = responseRecorder();
    await handler({ method: "GET", query: {}, headers: releaseHeaders() } as VercelRequest, recorder.response);
    expect(recorder.statusCode()).toBe(200);
    expect((recorder.body() as { courses: Array<{ course: { id: string } }> }).courses.map((runtime) => runtime.course.id)).toEqual(["route-only-course"]);
    tableRows.courses.pop();
  });

  it("returns an incomplete Draft alongside Published Courses to an admin", async () => {
    tableRows.profiles[0].role = "admin";
    const recorder = responseRecorder();
    await handler({ method: "GET", query: {}, headers: releaseHeaders() } as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(200);
    expect(recorder.body()).toMatchObject({ courses: [
      { course: { id: "route-only-course", lifecycle: "published" }, curriculumCoverages: [expect.any(Object)] },
      { course: { id: "empty-draft", lifecycle: "draft", targetOutcome: undefined }, curriculumCoverages: [], assignments: [], materials: [] }
    ] });
    tableRows.profiles[0].role = "student";
  });

  it("blocks direct publication when a Draft has no Knowledge route", async () => {
    tableRows.profiles[0].role = "admin";
    const recorder = responseRecorder();
    await handler({ method: "PATCH", query: {}, headers: releaseHeaders(), body: { courseId: "empty-draft", lifecycle: "published" } } as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(422);
    expect(recorder.body()).toMatchObject({ error: { code: preview ? "missing_content" : "course_structure_invalid" } });
    tableRows.profiles[0].role = "student";
  });

  it("allows a route-only Course to pass the direct publication gate", async () => {
    tableRows.profiles[0].role = "admin";
    const recorder = responseRecorder();
    let readinessDigest;
    if (preview) {
      tableRows.courses[0].lifecycle="draft";
      const unknown=responseRecorder();
      await handler({method:"GET",query:{readinessCourseId:"route-only-course"},headers: releaseHeaders()} as unknown as VercelRequest,unknown.response);
      expect(unknown.statusCode()).toBe(409);
      expect(unknown.body()).toMatchObject({error:{code:"reference_review_required",message:expect.stringContaining("课程编辑页")}});
      expect(serverRpc.mock.calls.some(([name])=>name==="publish_persisted_edition" || name==="reusable_point_revisions")).toBe(false);
      initialCatalog=true;
      const report = responseRecorder();
      await handler({method:"GET",query:{readinessCourseId:"route-only-course"},headers: releaseHeaders()} as unknown as VercelRequest,report.response);
      expect(report.statusCode()).toBe(200);
      expect(report.body()).toMatchObject({releaseReviewed:true,total:1,gaps:[]});
      readinessDigest=(report.body() as {digest:string}).digest;
      expect(readinessDigest).toMatch(/^[0-9a-f]{64}$/);
    }
    await handler({ method: "PATCH", query: {}, headers: releaseHeaders(), body: { courseId: "route-only-course", lifecycle: "published", readinessDigest } } as VercelRequest, recorder.response);
    if(preview) expect(serverRpc.mock.calls.filter(([name])=>name==="publish_persisted_edition")).toHaveLength(1);

    expect(recorder.statusCode()).toBe(200);
    expect(recorder.body()).toMatchObject({ courseId: "route-only-course", lifecycle: "published" });
    tableRows.courses[0].lifecycle="published";
    tableRows.profiles[0].role = "student";
  });

  it("validates Course-owned rows beyond the PostgREST default 1000-row page", async () => {
    tableRows.profiles[0].role = "admin";
    initialCatalog=true;
    tableRows.courses[0].lifecycle="draft";
    tableRows.materials.push({ course_id: "route-only-course", id: "large-material", display_order: 0, title: "Large", material_type: "pdf" });
    const segments = Array.from({ length: 1001 }, (_, index) => ({
      course_id: "route-only-course", material_id: "large-material", id: `segment-${String(index).padStart(4, "0")}`, display_order: index
    }));
    const mappings = segments.map((segment, index) => ({
      course_id: "route-only-course", id: `mapping-${String(index).padStart(4, "0")}`, material_id: "large-material",
      segment_id: index === 1000 ? "missing-segment-after-page-one" : segment.id, node_id: "route-knowledge"
    }));
    tableRows.material_segments.push(...segments);
    tableRows.material_knowledge_coverages.push(...mappings);
    const recorder = responseRecorder();

    await handler({ method: "PATCH", query: {}, headers: releaseHeaders(), body: { courseId: "route-only-course", lifecycle: "published" } } as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(422);
    expect(recorder.body()).toMatchObject({ error: { code: preview?"invalid_task_settings":"course_material_invalid" } });
    if(preview) {
      expect(JSON.stringify(recorder.body())).toContain("material:mapping-1000");
      expect(serverRpc.mock.calls.some(([name])=>name==="publish_persisted_edition")).toBe(false);
    }
    tableRows.courses[0].lifecycle="published";
    tableRows.material_knowledge_coverages.splice(-mappings.length);
    tableRows.material_segments.splice(-segments.length);
    tableRows.materials.pop();
    tableRows.profiles[0].role = "student";
  });

  it("creates an editable Draft without requiring targetOutcome", async () => {
    tableRows.profiles[0].role = "admin";
    const recorder = responseRecorder();
    await handler({ method: "POST", query: {}, headers: releaseHeaders(), body: { title: "Untargeted Draft" } } as VercelRequest, recorder.response);

    expect(recorder.statusCode()).toBe(201);
    expect(recorder.body()).toMatchObject({ courseId: expect.stringMatching(/^course-/) });
    tableRows.profiles[0].role = "student";
  });

  it("returns an owner-private Personal Draft to its learner owner", async () => {
    tableRows.courses.push({ id: "personal-draft", title: "Personal Draft", description: "Owner-only", generation_status: "draft", lifecycle: "draft", course_type: "personal", owner_user_id: "learner", revision: "creator-draft-1" });
    tableRows.course_curricula.push({ course_id: "personal-draft", id: "personal-draft:curriculum", generation_mode: "manual" });
    tableRows.curriculum_chapters.push({ course_id: "personal-draft", id: "personal-draft:chapter", title: "Route", description: "Route", display_order: 0, color: "#7567e8", outcome: "Goal" });
    tableRows.curriculum_lessons.push({ course_id: "personal-draft", id: "personal-draft:lesson", chapter_id: "personal-draft:chapter", title: "Route", display_order: 0 });
    tableRows.curriculum_coverages.push({ course_id: "personal-draft", id: "personal-draft:coverage", lesson_id: "personal-draft:lesson", node_id: "route-knowledge", role: "assess", display_order: 0 });
    tableRows.course_target_knowledge.push({ course_id: "personal-draft", knowledge_id: "route-knowledge", required: true });
    const recorder = responseRecorder();
    await handler({ method: "GET", query: {}, headers: releaseHeaders() } as VercelRequest, recorder.response);
    expect((recorder.body() as { courses: Array<{ course: { id: string; lifecycle: string; ownerUserId?: string } }> }).courses).toEqual(expect.arrayContaining([expect.objectContaining({ course: expect.objectContaining({ id: "personal-draft", lifecycle: "draft", ownerUserId: "learner" }) })]));
    [tableRows.courses, tableRows.course_curricula, tableRows.curriculum_chapters, tableRows.curriculum_lessons, tableRows.curriculum_coverages, tableRows.course_target_knowledge].forEach((rows) => rows.pop());
  });

  it("creates a Personal Draft from an owned Brief without requiring Material", async () => {
    tableRows.assistant_sessions.push({ id: "session", user_id: "learner" });
    tableRows.assistant_messages.push({ id: "brief-message", session_id: "session", structured_content: { type: "course_creation_brief", schemaVersion: 1, briefId: "brief", planningId: "plan", planningMessageId: "plan-message", goal: "Train a model", targetKnowledge: [{ id: "route-knowledge", title: "Route Knowledge", description: "A valid target" }], referenceMaterialIntent: "none" } });
    serverRpc.mockResolvedValueOnce({ data: [{ course_id: "personal-new-draft", lifecycle: "draft" }], error: null });
    const recorder = responseRecorder();
    await handler({ method: "POST", query: {}, headers: releaseHeaders(), body: {
      creationBriefMessageId: "brief-message",
      requirements: { goal: "Train a model", learnerFoundation: "Some Python", timeConstraint: "Two weeks", preferences: ["Practice first"] },
      scope: { targetKnowledgeIds: ["route-knowledge"], prerequisiteKnowledgeIds: [], optionalKnowledgeIds: [] },
      curriculum: { chapters: [{ id: "chapter", title: "First route", knowledgeIds: ["route-knowledge"] }] },
      creatorMetadata: { desiredMaterialKnowledgeIds: [], desiredMicroKnowledgeIds: [], desiredAssignmentKnowledgeIds: ["route-knowledge"] }
    } } as VercelRequest, recorder.response);
    expect(recorder.statusCode()).toBe(201);
    expect(recorder.body()).toEqual({ courseId: "personal-new-draft", lifecycle: "draft" });
    expect(serverRpc).toHaveBeenCalledWith("create_personal_course_draft_for_brief", expect.objectContaining({ p_owner_user_id: "learner", p_creation_brief_message_id: "brief-message", p_source_course_id: null, p_target_knowledge_ids: ["route-knowledge"] }));
    tableRows.assistant_sessions.pop(); tableRows.assistant_messages.pop();
  });

  it("resumes the same owner Draft by its Course Creation Brief and returns an opaque empty result to another user", async () => {
    tableRows.courses.push({ id: "personal-resume", title: "Resume", description: "Owner-only", generation_status: "draft", lifecycle: "draft", course_type: "personal", owner_user_id: "learner", revision: "creator-draft-1", creation_brief_message_id: "brief-resume" });
    tableRows.course_curricula.push({ course_id: "personal-resume", id: "personal-resume:curriculum", generation_mode: "manual" });
    tableRows.curriculum_chapters.push({ course_id: "personal-resume", id: "personal-resume:chapter", title: "Route", description: "Route", display_order: 0, color: "#7567e8", outcome: "Goal" });
    tableRows.curriculum_lessons.push({ course_id: "personal-resume", id: "personal-resume:lesson", chapter_id: "personal-resume:chapter", title: "Route", display_order: 0 });
    tableRows.curriculum_coverages.push({ course_id: "personal-resume", id: "personal-resume:coverage", lesson_id: "personal-resume:lesson", node_id: "route-knowledge", role: "assess", display_order: 0 });
    tableRows.course_target_knowledge.push({ course_id: "personal-resume", knowledge_id: "route-knowledge", required: true });
    const owner = responseRecorder();
    await handler({ method: "GET", query: { creationBriefMessageId: "brief-resume" }, headers: releaseHeaders() } as unknown as VercelRequest, owner.response);
    expect(owner.body()).toMatchObject({ courseId: "personal-resume", lifecycle: "draft" });
    createOptionalUserSupabase.mockResolvedValueOnce({ client: { from: (table: string) => queryResult(tableRows[table] ?? []), storage: { from: () => ({ createSignedUrl: vi.fn() }) } }, user: { id: "other-user" } });
    const other = responseRecorder();
    await handler({ method: "GET", query: { creationBriefMessageId: "brief-resume" }, headers: releaseHeaders() } as unknown as VercelRequest, other.response);
    expect(other.statusCode()).toBe(200);
    expect(other.body()).toEqual({ course: null, courseId: null, lifecycle: null });
    [tableRows.courses, tableRows.course_curricula, tableRows.curriculum_chapters, tableRows.curriculum_lessons, tableRows.curriculum_coverages, tableRows.course_target_knowledge].forEach((rows) => rows.pop());
  });

  it("activates Personal Course membership on completion without writing Knowledge progress", async () => {
    tableRows.courses.push({ id: "personal-publish", title: "Personal", description: "Personal", generation_status: "draft", lifecycle: "draft", course_type: "personal", owner_user_id: "learner", revision: "creator-draft-1" });
    tableRows.course_curricula.push({ course_id: "personal-publish", id: "personal-publish:curriculum", generation_mode: "manual" });
    tableRows.curriculum_chapters.push({ course_id: "personal-publish", id: "personal-publish:chapter", title: "Route", description: "Route", display_order: 0, color: "#7567e8", outcome: "Goal" });
    tableRows.curriculum_lessons.push({ course_id: "personal-publish", id: "personal-publish:lesson", chapter_id: "personal-publish:chapter", title: "Route", display_order: 0 });
    tableRows.curriculum_coverages.push({ course_id: "personal-publish", id: "personal-publish:coverage", lesson_id: "personal-publish:lesson", node_id: "route-knowledge", role: "assess", display_order: 0 });
    tableRows.course_target_knowledge.push({ course_id: "personal-publish", knowledge_id: "route-knowledge", required: true });
    const owner = { p_actor: "learner", p_course: "personal-publish" };
    const memberships: Row[] = [];
    const otherRpc = serverRpc.getMockImplementation()!;
    serverRpc.mockImplementation((name: string, args: Row) => {
      if (name === "personal_publication_stamp") {
        expect(args).toEqual(owner);
        return { data: "owner-source", error: null };
      }
      if (name !== "publish_personal_and_join") return otherRpc(name, args);
      expect(args).toEqual({ ...owner, p_revision: "creator-draft-1", p_lifecycle: "draft",
        p_stamp: "owner-source", p_gaps_reviewed: false });
      const course = tableRows.courses.find(row => row.id === args.p_course && row.owner_user_id === args.p_actor)!;
      course.lifecycle = "published";
      course.generation_status = "ready";
      memberships.push({ user_id: args.p_actor, course_id: args.p_course, is_active: true });
      return { data: null, error: null };
    });
    const directWrite = vi.fn(() => { throw new Error("Unexpected direct write during personal publication"); });
    createServerSupabase.mockReturnValue({
      from: (table: string) => Object.assign(queryResult(tableRows[table] ?? []), {
        update: directWrite, upsert: directWrite, insert: directWrite, delete: directWrite,
      }),
      rpc: serverRpc,
    });
    const recorder = responseRecorder();
    await handler({ method: "PATCH", query: {}, headers: releaseHeaders(), body: { courseId: "personal-publish", lifecycle: "published" } } as VercelRequest, recorder.response);
    expect(recorder.statusCode()).toBe(200);
    expect(tableRows.courses.find(row => row.id === "personal-publish")?.lifecycle).toBe("published");
    expect(memberships).toEqual([{ user_id: "learner", course_id: "personal-publish", is_active: true }]);
    expect(directWrite).not.toHaveBeenCalled();
    expect(serverRpc.mock.calls.map(([name]) => name)).toEqual([
      "personal_publication_stamp", "course_assessment_readiness", "publish_personal_and_join",
    ]);
    [tableRows.courses, tableRows.course_curricula, tableRows.curriculum_chapters, tableRows.curriculum_lessons, tableRows.curriculum_coverages, tableRows.course_target_knowledge].forEach((rows) => rows.pop());
  });
});
