import { scoreTrial } from "@/features/course/authoring/exerciseScoring";
import type { Exercise } from "@/features/course/authoring/exerciseDraft";
import { describe, it, expect, vi, afterEach } from "vitest";
import { Classroom, type Actor } from "@/app/preview/classroom";
import { respond } from "@/app/preview/respond";
import { editPointBodies, upgradePinnedReference, type PointReference } from "@/features/course/learningPoints/reference";
import { editPlatformPoint } from "@/features/course/learningPoints/platformReferences";
import { applyCourseAuthoringDraft } from "@/features/course/authoring/courseAuthoringDraft";
import { project } from "@/demo/preview/classroom/edition";
import { portablePackage } from "@/features/workflow/domain/v2/workflowPackage";
import { selectedSubmission } from "@/features/course/practice/resultDelivery";
import { groupStudentDeliveries, studentCourseVersions } from "@/features/course/classroom/courseCatalog";
import { records } from "@/app/preview/records";

function account(role: "student" | "teacher"): Actor {
  return { userId: role, profile: { role, capabilities: [], displayName: role } };
}
function request(room: Classroom, action: string, body?: object, id = "") {
  const query = new URLSearchParams({ resource: "classwork", action, id });
  return respond(room, new URL("/api/learner?" + query, "https://example.test"),
    body ? "POST" : "GET", JSON.parse(JSON.stringify(body ?? {})), vi.fn());
}

describe("signed-in classroom preview", () => {
  it("projects a fixed grade preview without private instructions, draft edits or learning evidence",()=>{
    const room=new Classroom();
    const {grant}=room.data.editions[0];
    const draft=room.data.books[0].draft!.state.microPaths![1];
    const first:Exercise=draft.units[0].steps[0];
    const grade=(step:Exercise)=>["柱状图","折线图","环形图"].map(label=>scoreTrial(step,label,"")?.points);
    expect(grade(first)).toEqual([1,2,0]);
    first.scoring!.rules[0].note="给 0 分";
    expect(grade(first)).toEqual([0,2,0]);
    room.changeAccount(account("student"));
    const path=room.practice.trial!(grant.id,grant.micro![1].id)!;
    const [choice,open]=path.units[0].steps;
    expect(choice).not.toHaveProperty("scoring");
    expect(grade(choice)).toEqual([1,2,0]);
    expect(scoreTrial(open,"","我举例说明")?.points).toBeNull();
    expect(room.data.steps).toHaveLength(0);
  });
  it("keeps the six exercises tied to the issued class and hides draft changes from students",()=>{
    const room=new Classroom();
    const {grant}=room.data.editions[0];
    const id=grant.micro![0].id;
    const trial=()=>room.practice.trial?.(grant.id,id);
    room.changeAccount(account("teacher"));
    expect(trial()).toBeUndefined();
    const draft=room.data.books[0].draft!.state.microPaths![0];
    draft.units[0].steps[0].body="new text";
    room.changeAccount(account("student"));
    expect(trial()?.units.flatMap(u=>u.steps)).toHaveLength(6);
    expect(trial()?.units[0].steps[0].body).not.toBe("new text");
    expect(room.practice.trial?.(room.data.editions[1].grant.id,id)).toBeUndefined();
    expect(room.data.steps).toHaveLength(0);
  });
  it("pins existing sample positions and keeps supplements, tasks and issued versions independent", () => {
    const room = new Classroom();
    room.changeAccount(account("teacher"));
    const book = room.data.books[0];
    const state = book.draft!.state;
    const issued = structuredClone(room.data.editions);
    expect(book.source.curriculumCoverages).toHaveLength(6);
    expect(state.pointReferences?.quality.revisionId).toBe("quality-v1");
    const {reference} = request(room,"reusable-knowledge",undefined,"quality") as {reference:PointReference};
    const next = upgradePinnedReference(editPointBodies(state,{quality:"本课补充"}),"quality",reference);
    expect(next.pointReferences.quality).toMatchObject({revisionId:"quality-v2",supplement:"本课补充"});
    const copied = editPlatformPoint(next,book.source,"notes","本课正文","draft-notes");
    const runtime = applyCourseAuthoringDraft(book.source,copied);
    const ids = runtime.curriculumCoverages.map(c=>c.nodeId);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(ids).not.toContain("notes");
    expect(runtime.curriculumCoverages.find(p=>p.nodeId==="draft-notes")?.lessonId).toBe("lesson-notes");
    expect(runtime.assignmentCoverages.find(t=>t.assignmentId==="compare")?.nodeId).toBe("draft-notes");
    expect(room.data.editions).toEqual(issued);
    const paths = (revision:string) => respond(room,new URL("/api/learner?resource=classwork&action=reusable-knowledge&id=notes&copyRevision="+revision,
      "https://example.test"),"GET",{},vi.fn());
    expect(paths("notes-v1")).toMatchObject({paths:[{knowledgeId:"notes"}]});
    expect(()=>paths("other")).toThrow();
    room.changeAccount(account("student"));
    expect(()=>paths("notes-v1")).toThrow();
  });

  it("keeps one course with independent releases, original questions and reviewed attempts after reload", () => {
    const room = new Classroom(JSON.parse(JSON.stringify(new Classroom().data)));
    room.changeAccount(account("student"));
    const {access, deliveries} = room.mine();
    expect(groupStudentDeliveries(deliveries,access)).toMatchObject([{revision:3}]);
    const options = studentCourseVersions(deliveries,access);
    expect(options.map(v=>v.revision)).toEqual([3,2,1]);
    expect(options.map(v=>room.edition(v.deliveryId).map.chapters.length)).toEqual([3,2,1]);
    const rounds = deliveries.filter(row=>row.taskId==="compare");
    expect(rounds.map(d=>[d.roundNumber,d.revision,d.latest?.status])).toEqual([
      [3,3,undefined],[2,2,"needs_revision"],[1,1,"accepted"],
    ]);
    expect(new Set(rounds.map(d=>d.roundId)).size).toBe(3);
    for (const row of deliveries.filter(d=>d.taskId==="journal" || d.taskId==="audit")) {
      const source = room.delivery(row.id).outputSources?.[0];
      expect(deliveries.find(d=>d.id===source?.deliveryId)).toMatchObject({
        revision:row.revision,roundNumber:row.roundNumber,taskId:row.taskId==="journal"?"compare":"check"
      });
    }
    expect(new Set(rounds.map(d=>room.delivery(d.id).task.description)).size).toBe(3);
    const [latest,old] = room.history(rounds[2].id);
    expect(room.receipt(latest)).toMatchObject({revision:1,roundNumber:1,submission:{status:"accepted"}});
    expect(room.receipt(old)).toMatchObject({revision:1,submission:{status:"needs_revision"}});
    expect(records(room,new URLSearchParams("range=last30")).resultTotal).toBe(3);
    room.changeAccount(account("teacher"));
    expect(room.receipt(old).readOnly).toBe(true);
    expect(room.roster(rounds[1].roundId).rows[0].latest?.id).toBe(rounds[1].latest?.id);
  });

  it("keeps the previous release, publishes only selected tasks and shares the new plan across logins", () => {
    const room = new Classroom();
    const first = room.data.editions[0];
    const { courseId, classId } = first.grant;
    const milestones = room.practice.milestones!;
    room.changeAccount(account("teacher"));
    expect(first.links).toHaveLength(2);
    const task = first.links[0].source;
    milestones.mark(courseId, task, false);
    const draft = project(room.book(courseId));
    const settings = Object.fromEntries(draft.tasks.slice(0, 3).map((t, i) => [t.id, i !== 1]));
    const publish = { course: courseId, classId, requestId: "publish", mode: "update", digest: draft.digest,
      revision: draft.revision, taskIds: Object.keys(settings) };
    room.practice.publish(courseId, classId, settings, publish.requestId);
    expect(request(room, "publish", publish)).toMatchObject({ count: 2 });
    request(room, "publish", publish);
    expect(room.data.editions.map(e=>e.grant.revision)).toEqual([4,3,2,1]);
    room.changeAccount();
    expect(() => request(room, "mine")).toThrow();
    const reloaded = new Classroom(JSON.parse(JSON.stringify(room.data)));
    reloaded.changeAccount(account("student"));
    const {grant,rows,privateIds} = reloaded.data.editions[0];
    expect(rows).toHaveLength(2);
    expect(privateIds).toEqual([draft.tasks[1].id]);
    expect(reloaded.practice.milestones!.read(courseId, grant.revision, classId).has(task)).toBe(false);
    expect(reloaded.practice.milestones!.read(courseId, first.grant.revision, classId).has(task)).toBe(true);
    expect(() => request(reloaded, "publish", publish)).toThrow();
    expect(() => reloaded.practice.milestones!.mark(courseId, task, true)).toThrow();
  });

  it("accepts only complete, version-bound results and keeps a field-only receipt", async () => {
    const room = new Classroom();
    room.changeAccount(account("student"));
    const d = room.delivery(room.rows.find(r => r.taskId === "sum")!.id);
    const {task, releaseId} = d;
    const {definition, editor} = task.starter!.root;
    const pack = portablePackage({format:"eduflow.workflow", version:2, root:{definition,editor,resourceHints:[]}, children:[]}, "pinned");
    const caseResults = task.cases.map((c,i) => ({caseId:c.id, runId:crypto.randomUUID(), name:c.name, revision:1,
      output:{total:i ? 18 : 24}})).reverse();
    const context = {owner:"student", task, deliveryId:d.id, releaseId, inputs:{}};
    const work = {version:1 as const, workflowId:definition.workflowId, revision:1, pack, caseResults};
    const artifact = await selectedSubmission(work, context);
    request(room, "start", {releaseId}, d.id);
    const send = (artifact:unknown) => request(room, "submit", {requestId:"results",releaseId,artifact},d.id);
    await expect(send(await selectedSubmission({...work,caseResults:caseResults.slice(1)}, context))).rejects.toThrow();
    await expect(send({...artifact,releaseId:"other"})).rejects.toThrow();
    await expect(send({...artifact,caseResults:caseResults.map(c => ({...c,output:{}}))})).rejects.toThrow();
    expect(room.history(d.id)).toEqual([]);
    await send(artifact);
    await send(artifact);
    expect(room.history(d.id)).toHaveLength(1);
    room.changeAccount(account("teacher"));
    const receipt = room.receipt(room.history(d.id)[0]);
    expect(receipt.submission.selectedResults?.caseResults).toEqual(caseResults);
    expect(receipt.submission.selectedResults).not.toHaveProperty("pack");
    expect(receipt.submission).toMatchObject({metrics:{runs:2,cases:2},runs:[]});
    expect(receipt.review?.canGrade).toBe(true);
  });

  it("keeps source visibility, the original text and the submitted version together", async () => {
    const room = new Classroom();
    room.changeAccount(account("teacher"));
    const {courseId:course,classId} = room.data.editions[0].grant;
    const {digest,revision} = project(room.book(course));
    const publication = {course,classId,digest,revision,mode:"update",requestId:"private",taskIds:["compare","journal"]};
    room.practice.publish(course,classId,{compare:false,journal:true},"private");
    expect(() => request(room,"publish",publication)).toThrow(/来源/);
    expect(() => request(room,"publish",{...publication,taskIds:["journal"]})).toThrow(/来源/);
    expect(room.data.editions.map(e=>e.grant.revision)).toEqual([3,2,1]);
    room.changeAccount(account("student"));
    const source = room.rows.find(d=>d.taskId==="compare")!;
    const task = room.delivery(room.rows.find(d=>d.taskId==="journal")!.id);
    expect(task.outputSources).toMatchObject([{title:source.title,deliveryId:source.id}]);
    const value = "本次收到 42 份问卷。";
    const body = {value,type:"text",generatedAt:new Date().toISOString()};
    await request(room,"save-output",{releaseId:source.releaseId,requestId:"save",outputId:"note",body},source.id);
    const snapshot = room.data.outputs[0].id;
    request(room,"start",{releaseId:task.releaseId},task.id);
    const send = (text:string,answer?:string) => request(room,"submit",{releaseId:task.releaseId,requestId:"linked",
      artifact:{version:2,response:{kind:"answer",text}},inputs:{answer}},task.id);
    await expect(send(value)).rejects.toThrow();
    await expect(send("已删除的原文",snapshot)).rejects.toThrow();
    await send(value+"样本具有代表性吗？",snapshot);
    request(room,"revoke-output",{releaseId:source.releaseId,snapshot},source.id);
    expect(room.available(task)).toHaveLength(0);
    room.changeAccount(account("teacher"));
    expect(room.receipt(room.history(task.id)[0])).toMatchObject({inputs:[{body,version:1}],
      outputSources:[{title:source.title,outputContract:{outputs:[{name:"观察笔记"}]}}]});
  });

  it("distinguishes a learning prerequisite from milestone links and isolates peer history", () => {
    const room = new Classroom();
    room.changeAccount(account("student"));
    const edition=room.data.editions[0];
    const last=room.rows.find(r=>r.taskId==="conclusion")!;
    expect(room.progress(edition).blocked).toContain("report");
    expect(room.delivery(last.id).blocked).toBeTruthy();
    expect(() => request(room,"start",{},last.id)).toThrow();
    request(room,"complete-reading",{accessId:edition.grant.id,pointId:"proportion"});
    expect(room.delivery(last.id).blocked).toBeFalsy();
    request(room,"start",{},last.id);
    const [latest,old]=room.data.submissions;
    expect(() => request(room,"own-submission",undefined,latest.id)).toThrow();
    expect(records(room,new URLSearchParams()).resultTotal).toBe(0);
    room.changeAccount(account("teacher"));
    const {rows}=room.roster(edition.rows[0].roundId);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({latest:{id:latest.id},versions:[{id:old.id}]});
    expect(room.receipt(old).readOnly).toBe(true);
    expect(room.receipt(latest).readOnly).toBe(false);
    const {courseId:course,classId}=edition.grant;
    const preview=project(room.book(course));
    request(room,"publish",{course,classId,requestId:"update",mode:"update",taskIds:["compare","conclusion"],
      digest:preview.digest,revision:preview.revision});
    const roster=room.roster(edition.rows[0].roundId);
    expect(roster.rows.map(r=>r.version)).toEqual([4,3]);
    expect(roster.rows[1].latest?.id).toBe(latest.id);
    room.changeAccount(account("student"));
    expect(room.mine().deliveries.filter(d=>d.roundId===last.roundId).map(d=>d.id)).toEqual([last.id]);
  });

  it("uses the class request shapes for submission, retry, withdrawal, review and records", async () => {
    const room = new Classroom();
    const row = room.rows[0];
    const payload = { releaseId:row.releaseId, requestId: "send", artifact: { version: 2, response: { kind: "answer", text: "示例回答" } } };
    room.changeAccount(account("student"));
    request(room, "start", {}, row.id);
    await request(room, "submit", payload, row.id);
    await request(room, "submit", payload, row.id);
    expect(room.history(row.id)).toHaveLength(1);
    const old = room.history(row.id)[0].id;
    request(room, "withdraw", { id: old, source: "panel" });
    expect(room.current(row).latest).toBeNull();
    await request(room, "submit", { ...payload, requestId: "again" }, row.id);
    const { id } = room.history(row.id)[0];
    const judgments = room.task(row).acceptanceCriteria.map((rubric,index) =>
      ({index, rubric, evidence: "符合标准", passed: true}));
    const review = {judgments, feedback:"已核对"};
    expect(() => request(room, "review", review, id)).toThrow();
    room.changeAccount(account("teacher"));
    expect(() => request(room, "review", review, old)).toThrow();
    expect(() => request(room, "review", { ...review, judgments: [] }, id)).toThrow();
    expect(request(room, "review", review, id)).toMatchObject({receipt:{status:"accepted"}});
    room.changeAccount(account("student"));
    expect(request(room, "own-submission", undefined, id)).toMatchObject({submission:{status:"accepted",feedback:"已核对"}});
    expect(records(room, new URLSearchParams()).resultTotal).toBe(1);
    expect(records(room, new URLSearchParams("history=1")).resultTotal).toBe(2);
  });
});

describe("live data isolation", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it("keeps the normal build on its existing transport", async () => {
    vi.stubEnv("VITE_EDUFLOW_FRONTEND_DEMO", "false");
    const {previewResponse, installPreviewTransport} = await import("@/shared/api/previewTransport");
    expect(() => installPreviewTransport(vi.fn())).toThrow();
    expect(previewResponse(new URL("https://example.test/api/courses"), "GET")).toBeUndefined();
  });
  it("only lets the authenticated profile read and login operations through", async () => {
    vi.stubEnv("VITE_EDUFLOW_FRONTEND_DEMO", "true");
    vi.stubEnv("VITE_SUPABASE_URL", "https://accounts.example.test");
    const {isLoginRequest, previewResponse, installPreviewTransport} = await import("@/shared/api/previewTransport");
    const url = (path: string) => new URL(path, "https://accounts.example.test");
    expect(isLoginRequest(url("/auth/v1/token?grant_type=password"),"POST")).toBe(true);
    expect(isLoginRequest(url("/auth/v1/logout?scope=local"),"POST")).toBe(true);
    expect(isLoginRequest(url("/auth/v1/logout?scope=global"),"POST")).toBe(false);
    expect(isLoginRequest(url("/rest/v1/courses"),"GET")).toBe(false);
    expect(isLoginRequest(url("/auth/v1/user"),"PUT")).toBe(false);
    const profile = url("/api/knowledge?view=profile");
    expect(previewResponse(profile, "GET")).toBeUndefined();
    expect(() => previewResponse(url("/api/courses"), "GET")).toThrow();
    installPreviewTransport(() => new Response(null, {status:422}));
    expect((await previewResponse(profile, "POST"))?.status).toBe(422);
    expect((await previewResponse(url("/api/unknown"), "GET"))?.status).toBe(422);
    expect((await previewResponse(url("/api/unknown"), "POST", new FormData()))?.status).toBe(403);
  });
});
