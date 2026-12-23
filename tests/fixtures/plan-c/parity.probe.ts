// Run with pnpm exec tsx --test tests/fixtures/plan-c/parity.probe.ts.
// Assertions describe the target. Failures at baseline are recorded in PLAN_C_V17.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classPointProgress } from "../../../api/_lib/classPointProgress";
import { platformTasks } from "../../../api/_lib/platformTasks";
import { projectCourseProgress } from "@/features/course/path/courseLearnerProjection";
import { courseStops } from "@/features/course/classroom/courseStops";
import { releaseIssues } from "@/features/course/classroom/courseRelease";
import { mapRecordEvents } from "@/shared/learning/records";

const grant = { id: "g", courseId: "c", classId: "class-a", revision: 1, publishedAt: "2026-01-01" };
const nodes = ["a","b"].map(id => ({ id, title: id, content: "", materials: [],
  tasks: [{ id, title: id, required: true, practiceOnly: true, completionCriterion: "accepted", mode: "instruction" }] }));
const relations = [{ source: "a", target: "b", strength: "hard", relation: "prerequisite" }];
const map = { chapters: [{ id: "ch", title: "C", nodes }], relations };
const assignments = nodes.map((n, order) => ({ ...n.tasks[0], order, pointPlacement: { nodeId: n.id, required: true }, prerequisites: [] }));
const rows = assignments.map(t => ({ id: t.id, revision: 1, taskId: t.id, publishedAt: grant.publishedAt }));
const runtime = { course: { id: "c", lifecycle: "published" }, assignments, lessons: [{ id: "l", order: 0 }],
  curriculumCoverages: nodes.map(({id}, order) => ({nodeId: id, lessonId: "l", order})), assignmentCoverages: [], assignmentDependencies: [], relations };
const latest = { status: "accepted", created_at: "2026-01-02", reviewed_at: "2026-01-03" };
const optionalMap = { ...map, chapters: [{...map.chapters[0], nodes: [
  { ...nodes[0], revisionId: "rev", tasks: [{...nodes[0].tasks[0], required: false}] }, nodes[1]] }] };
const optionalTasks = [{ ...assignments[0], required: false, pointPlacement: { nodeId: "a", required: false } }, assignments[1]];

test("A48 optional practice never enters the required denominator", () => {
  for (const status of [undefined,"submitted","accepted"]) {
    const progress = classPointProgress("s", grant, optionalMap, [{ ...rows[0], latest: status && {...latest,status} },rows[1]],1,new Set());
    assert.deepEqual(progress.optional, ["a"]);
    const projection = projectCourseProgress({ runtime: {...runtime, assignments: optionalTasks}, records: [],
      courseState: {assignmentStates: {a: {status}}} });
    assert.equal(projection.pointStates.get("a")?.optional, true);
  }
});
test("A49 acceptance unlocks a completion prerequisite without mastery", () => {
  for (const status of ["submitted","accepted"]) {
    const progress = classPointProgress("s", grant, map, [{ ...rows[0], latest: {...latest,status} },rows[1]],1,new Set());
    assert.equal(progress.blocked?.includes("b") ?? false, status !== "accepted");
    const projection = projectCourseProgress({runtime,records:[],graph:{edges:relations},
      courseState:{assignmentStates:{a:{status}}}});
    assert.equal(projection.assignments.find(t=>t.assignmentId==="b")?.eligibility.canStart, status === "accepted");
    assert.equal(projection.statusByNode.size,0);
  }
});
test("A50 both publishers reject a mixed dependency deadlock", () => {
  const mixed = [{...assignments[0],outputContract:{outputs:[],references:[{taskId:"b",outputId:"x",input:"answer",required:true}]}},
    {...assignments[1],outputContract:{outputs:[{id:"x",name:"text",field:"answer",type:"text"}],references:[]}}];
  assert.ok(releaseIssues(map,mixed).includes("unreachable:complete:a"));
  assert.throws(() => platformTasks({...runtime, assignments: mixed}), error => {
    assert.deepEqual(error.details.issues, releaseIssues(map,mixed));
    return true;
  });
});
test("A51 a revision alone does not make an optional point completable", () => {
  const progress = classPointProgress("s",grant,optionalMap,[{...rows[0],latest},rows[1]],1,new Set(["a"]));
  assert.ok(progress.blocked?.includes("b"));
  assert.ok(releaseIssues(optionalMap,optionalTasks).length);
});
test("A55 preview and learner both show one step per point", () => {
  const states = new Map([["b","已布置"]]);
  for (const role of ["learner","preview"]) {
    const route = courseStops(map,new Set(),role,states,new Set(),role === "learner",new Set());
    assert.deepEqual(route.steps.map(s => s.id), ["a","b"]);
  }
});
test("A62 activity links open the designated receipt", () => {
  const events = mapRecordEvents({ courses:[{id:"c",title:"C"}], assignments:[{course_id:"c",id:"a",title:"A"}],
    attempts:["first","second"].map((id,i)=>({ id, course_id:"c",assignment_id:"a",attempt_number:i+1,submitted_at:"2026-01-02" })),
    knowledge:[], curriculumCoverages:[], assignmentCoverages:[], lessons:[], chapters:[], microPaths:[], microEvidence:[], results:[], routeVersions:[],liveWorkflows:[] });
  assert.equal(events.length,2);
  for (const e of events) assert.equal(new URL(e.links[0].to,"http://localhost").searchParams.get("attemptId"), e.id.slice("practice:".length));
});
test("A65 skip pending issue when an independent point is ready", () => {
  const independent = {...map, relations:[]};
  const progress = classPointProgress("s",grant,independent,[rows[1]],1,new Set());
  const route = courseStops(independent,new Set(progress.learned),"learner",new Map([["b","已布置"]]),new Set(progress.learning),true,new Set(progress.optional));
  assert.equal(route.current?.id,"b");
});
