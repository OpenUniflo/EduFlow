import { describe, expect, it } from "vitest";
import { buildHomeCourseProjection, projectCourseProgress } from "@/features/course/path/courseLearnerProjection";
import { buildCourseGraphData, type CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { UserAssignmentState, UserAssignmentStatus, UserCourseState } from "@/features/course/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import { buildMyCourses } from "./myPanelProjection";
import { platformNextPractice } from "@/features/course/path/platformNextPractice";
import { practiceDraftAddress, parsePracticeDraft } from "@/features/course/practice/practiceDraftStorage";
import { routeOnlyKnowledgeGraph } from "@/features/course/runtime/courseFoundation.fixture";
import { NAVIGATION_POLICY_VERSION } from "@/shared/learning/navigation";

type AssignmentFixture = { id: string; title: string; order: number };

function runtime(courseId: string, title: string, nodeIds: string[], assignments: AssignmentFixture[] = []): CourseRuntimeData {
  return {
    course: { id: courseId, title, description: "", lifecycle: "published" },
    curriculum: { id: `${courseId}-curriculum`, courseId, generationMode: "manual" },
    chapters: [{ id: `${courseId}-chapter`, courseId, title: "Chapter", description: "", order: 0, color: "#6078db", outcome: "" }],
    lessons: [{ id: `${courseId}-lesson`, courseId, chapterId: `${courseId}-chapter`, title: "Lesson", order: 0 }],
    curriculumCoverages: nodeIds.map((nodeId, order) => ({ id: `${courseId}-coverage-${order}`, courseId, lessonId: `${courseId}-lesson`, nodeId, role: "introduce" as const, order })),
    curriculumSequences: [],
    assignments: assignments.map((assignment) => ({
      id: assignment.id,
      courseId,
      order: assignment.order,
      title: assignment.title,
      description: "",
      requirements: [],
      expectedOutput: "",
      acceptanceCriteria: [],
      mode: "instruction"
    })),
    assignmentCoverages: assignments.map((assignment, order) => ({ id: `${courseId}-assignment-coverage-${order}`, assignmentId: assignment.id, nodeId: nodeIds[0]!, role: "practice" as const })),
    assignmentDependencies: [],
    chapterOutcomes: [],
    assignmentOutcomeCompositions: [],
    finalProjects: [],
    finalProjectOutcomeCompositions: [],
    materials: [],
    materialKnowledgeCoverages: [],
    revision: "v1"
  };
}

function requiredCourse(course:CourseRuntimeData):CourseRuntimeData {
  return {...course,targetKnowledge:course.curriculumCoverages.map(({nodeId})=>({nodeId,courseId:course.course.id,required:true})),
    assignments:course.assignments.map(a=>({...a,completionCriterion:"accepted"})),
    assignmentCoverages:course.assignmentCoverages.map(c=>({...c,required:true}))};
}

function assignmentState(assignmentId: string, status: UserAssignmentStatus, updatedAt?: string): UserAssignmentState {
  return { assignmentId, status, ...(updatedAt ? { updatedAt } : {}) };
}

function state(courseId: string, assignmentStates: UserAssignmentState[], updatedAt: string, isActive = true): UserCourseState {
  return {
    userId: "learner",
    courseId,
    isActive,
    assignmentStates: Object.fromEntries(assignmentStates.map((entry) => [entry.assignmentId, entry])),
    materialStates: {},
    updatedAt
  };
}

const learned = (nodeId: string, updatedAt = "2026-01-01T00:00:00Z"): UserKnowledgeRecord => ({ nodeId, status: "learned", updatedAt });

describe("whole course route status", () => {
  function project(records: UserKnowledgeRecord[], status: UserAssignmentStatus = "not_started") {
    return buildHomeCourseProjection({
      runtime: requiredCourse(runtime("course", "Course", ["first", "later"], [{ id: "task", title: "Task", order: 0 }])),
      records,
      courseState: state("course", [assignmentState("task", status)], "2026-01-01"),
      microFor: (id) => ({ pathId: id, title: id })
    });
  }

  it("counts progress beyond an untouched first segment, excluding other courses", () => {
    const route = project([learned("later")]);
    expect(route.segment.started).toBe(false);
    expect(route.routeStatus).toBe("in_progress");
    expect(project([learned("outside"), { nodeId: "first", status: "explore" }], "not-started").routeStatus).toBe("not_started");
    expect(project([{ nodeId: "later", status: "learning" }]).routeStatus).toBe("in_progress");
    expect(project([], "started").routeStatus).toBe("in_progress");
  });

  it("requires all course knowledge and assignments for completion", () => {
    const firstDone = project([learned("first")], "accepted");
    expect(firstDone.segment.complete).toBe(true);
    expect(firstDone.routeStatus).toBe("in_progress");
    const allLearned = [learned("first"), learned("later")];
    expect(project(allLearned, "submitted").routeStatus).toBe("in_progress");
    expect(project(allLearned, "accepted").routeStatus).toBe("completed");
  });
});

describe("My current Courses", () => {
  it("lists every active unfinished Course, newest activity first, and excludes a completed Course", () => {
    const older = requiredCourse(runtime("older", "Older Course", ["older-node-1", "older-node-2"]));
    const newer = requiredCourse(runtime("newer", "Newer Course", ["newer-node"]));
    const unmarked = runtime("finished", "Finished Course", ["finished-node"]);
    const finished = requiredCourse(unmarked);
    const records = [learned("older-node-1"), learned("finished-node")];
    expect(buildMyCourses({courses:[{runtime:unmarked,state:state("finished",[],"2026-01-04")}],records}))
      .toMatchObject([{total:0,learned:0}]);
    const nextStepByCourse = new Map([
      ["older", { kind: "micro" as const, title: "下一步小练习" }],
      ["newer", { kind: "assignment" as const, title: "下一个任务" }]
    ]);
    const courses = buildMyCourses({
      courses: [
        { runtime: older, state: state("older", [], "2026-01-01T00:00:00Z") },
        { runtime: newer, state: state("newer", [], "2026-01-03T00:00:00Z") },
        { runtime: finished, state: state("finished", [], "2026-01-04T00:00:00Z") }
      ],
      records,
      nextStepByCourse
    });
    expect(courses.map((course) => course.id)).toEqual(["newer", "older"]);
    expect(courses.find((course) => course.id === "older")).toMatchObject({ learned: 1, total: 2, nextStep: { kind: "micro", title: "下一步小练习" } });
    expect(courses.find((course) => course.id === "newer")?.nextStep).toEqual({ kind: "assignment", title: "下一个任务" });
  });

  it("keeps a Course current while an Assignment is unfinished even when all Knowledge is learned", () => {
    const unmarked = runtime("course", "Course", ["node"], [{ id: "task", title: "Task", order: 0 }]);
    const course = requiredCourse(unmarked);
    const rows = (runtime: CourseRuntimeData, status: UserAssignmentStatus, active = true) => buildMyCourses({
      courses:[{ runtime, state: state("course", [assignmentState("task", status)], "2026-01-01", active) }],
      records:[learned("node")]
    });
    expect(rows(unmarked, "accepted").map(row => row.id)).toEqual(["course"]);
    expect(rows(course, "submitted").map(row => row.id)).toEqual(["course"]);
    expect(rows(course, "accepted")).toEqual([]);
    expect(rows(course, "accepted", false)).toEqual([]);
  });
});

describe("My required task rows", () => {
  const first = runtime("course-a", "Course A", ["a-node"], [
    { id: "a-next", title: "A next", order: 0 },
    { id: "a-fix", title: "A fix", order: 1 }
  ]);
  const second = runtime("course-b", "Course B", ["b-node"], [
    { id: "b-next", title: "B next", order: 0 },
    { id: "b-wait", title: "B wait", order: 1 }
  ]);

  const records = [learned("a-node"), learned("b-node")];
  function point(runtime: CourseRuntimeData, courseState: UserCourseState) {
    return projectCourseProgress({runtime: requiredCourse(runtime), courseState, records});
  }
  function advice(course: CourseRuntimeData, task: string) {
    return platformNextPractice(course, {
      policyVersion: NAVIGATION_POLICY_VERSION, courseId: course.course.id, courseRevision: course.revision,
      path: [], skippedNodeIds: [], nextAction: {
        kind: "practice", nodeId: course.curriculumCoverages[0].nodeId, resourceId: task, resourceKind: "assignment",
        reasonCode: "complete_required_assignment", reason: "开始实践任务"
      }
    });
  }

  it("lists only each Course's next Assignment when every real task is untouched", () => {
    const courses = [
      { runtime: first, state: state("course-a", [], "2026-01-01") },
      { runtime: second, state: state("course-b", [], "2026-01-02") }
    ];
    const summaries = buildMyCourses({ courses, records, nextStepByCourse: new Map([
      ["course-a", {kind: "assignment", title: "A next", nextPractice: advice(first, "a-next")}],
      ["course-b", {kind: "assignment", title: "B next", nextPractice: advice(second, "b-next")}]
    ]) });
    expect(summaries.map(row => row.id)).toEqual(["course-b", "course-a"]);
    expect(summaries.map(row => row.nextStep?.nextPractice)).toMatchObject([
      { courseId: "course-b", assignmentId: "b-next", title: "B next" },
      { courseId: "course-a", assignmentId: "a-next", title: "A next" }
    ]);
  });

  it("orders needs_revision > in_progress > next > pending and keeps Courses on the row", () => {
    const a = state("course-a", [
      assignmentState("a-fix", "needs_revision", "2026-01-01T00:00:00Z"),
      assignmentState("a-next", "not_started")
    ], "2026-01-01");
    const b = state("course-b", [
      assignmentState("b-next", "started", "2026-01-05T00:00:00Z"),
      assignmentState("b-wait", "submitted", "2026-01-06T00:00:00Z")
    ], "2026-01-06");
    // Each course has its own frontier. A waiting receipt cannot displace a ready task.
    const left = point(first, a), right = point(second, b);
    expect(left.assignments).toMatchObject([
      {assignment: {courseId: "course-a", id: "a-next"}, status: "not_started", eligibility: {cta:"开始实践任务", canStart:true}},
      {assignment: {courseId: "course-a", id: "a-fix"}, status: "needs_revision", eligibility: {cta:"继续修改", canStart:true}}
    ]);
    expect(right.assignments).toMatchObject([
      {assignment: {courseId: "course-b", id: "b-next"}, status: "started", eligibility: {cta:"继续实践任务", canStart:true}},
      {assignment: {courseId: "course-b", id: "b-wait"}, status: "submitted", eligibility: {cta:"查看提交", viewOnly:true, canStart:false}}
    ]);
    expect(left.frontier.current?.taskId).toBe("a-next");
    expect(right.frontier.current?.taskId).toBe("b-next");
    expect(buildMyCourses({courses:[{runtime:first,state:a},{runtime:second,state:b}],records}).map(row => row.title))
      .toEqual(["Course B", "Course A"]);
  });

  it("sorts the same urgency by the latest task update, then deterministically", () => {
    const courses = [
      { runtime: first, state: state("course-a", [
        assignmentState("a-fix", "started", "2026-01-02T00:00:00Z"),
        assignmentState("a-next", "started", "2026-01-04T00:00:00Z")
      ], "2026-01-04") },
      { runtime: second, state: state("course-b", [
        assignmentState("b-next", "started", "2026-01-03T00:00:00Z")
      ], "2026-01-03") }
    ];
    const graph = {...routeOnlyKnowledgeGraph, nodes: records.map(record => ({...routeOnlyKnowledgeGraph.nodes[0], id: record.nodeId}))};
    const contexts = courses.flatMap(({runtime, state}) => buildCourseGraphData(runtime,state,graph,records).knowledgeNodes[0].assignmentContexts);
    expect(contexts.filter(item => item.state).map(item => [item.assignment.courseId,item.assignmentId,item.state?.status,item.state?.updatedAt]))
      .toEqual([["course-a","a-next","started","2026-01-04T00:00:00Z"], ["course-a","a-fix","started","2026-01-02T00:00:00Z"], ["course-b","b-next","started","2026-01-03T00:00:00Z"]]);
    expect(courses.flatMap(({runtime, state}) => point(runtime, state).assignments)
      .filter(row => row.eligibility.cta === "继续实践任务").map(row => row.assignmentId)).toEqual(["a-next","a-fix","b-next"]);
    expect(buildMyCourses({courses:[...courses].reverse(),records}).map(row=>row.id)).toEqual(["course-a","course-b"]);
  });

  it("treats an unsubmitted draft as in progress and never duplicates the route's next task", () => {
    const scope = {account:"learner", course:"course-a", task:"a-next", revision:first.revision, versioned:true};
    const drafts = new Map([[practiceDraftAddress(scope).key,{note:"partial work",link:""}]]);
    expect(parsePracticeDraft(drafts.get(practiceDraftAddress(scope).key))?.note).toBe("partial work");
    expect(drafts.has(practiceDraftAddress({...scope, account:"other"}).key)).toBe(false);
    expect(drafts.has(practiceDraftAddress({...scope, revision:"v2"}).key)).toBe(false);
    const projection = point(first, state("course-a",[assignmentState("a-next","not_started")],"2026-01-01"));
    const target = projection.frontier.current?.taskId;
    expect(target).toBe("a-next");
    expect(projection.assignments.filter(item => item.assignmentId === target)).toMatchObject([{ status:"not_started" }]);
    expect(advice(first, "a-next")?.links).toHaveLength(1);
  });

  it("returns no rows when nothing needs action, including an already accepted next Assignment", () => {
    const b = state("course-b",[assignmentState("b-next","accepted")],"2026-01-01");
    const projection = point(second, b);
    expect(projection.assignments[0]).toMatchObject({assignmentId:"b-next", eligibility:{canStart:false,viewOnly:true}});
    expect(projection.frontier.current?.taskId).toBe("b-wait");
    const single = requiredCourse(second);
    single.assignmentCoverages[1].required = false;
    expect(buildMyCourses({courses:[{runtime:single,state:b}],records,
      nextStepByCourse:new Map([["course-b",{kind:"assignment",title:"B next",nextPractice:advice(second,"b-next")}]])})).toEqual([]);
  });
});

it("finishes a practice-only course by its own criterion, reopening it after return or withdrawal",()=>{
  const course=runtime("practice","Practice",["p"],[{id:"task",title:"Task",order:0}]);
  course.assignmentCoverages=[];
  course.assignments[0].pointPlacement={nodeId:"p",required:true};
  course.assignments[0].completionCriterion="submitted";
  const list=(status:UserAssignmentStatus)=>buildMyCourses({
    courses:[{runtime:course,state:state("practice",[assignmentState("task",status)],"2026-01-01")}],records:[]});
  expect(list("submitted")).toEqual([]);
  expect(list("needs_revision")[0].learned).toBe(0);
  expect(list("started")[0].learned).toBe(0);
  course.assignments[0].completionCriterion="accepted";
  expect(list("submitted")[0].learned).toBe(0);
  expect(list("accepted")).toEqual([]);
});
