import { describe, expect, it } from "vitest";
import { issuedCourseMap, readClassCourseCounts } from "./classCourseGraph";

const map = { title: "test", chapters: [{ id: "chapter", title: "", nodes: [{
  id: "point", title: "", content: "", materials: [],
  tasks: [{ id: "a", title: "new title", required: true }, { id: "b", title: "other class" }],
}] }] };
const old = { id: "one", taskId: "a", revision: 1, publishedAt: "2026-01-01", title: "issued" };
const next = { id: "two", taskId: "b", revision: 2, publishedAt: "2026-01-02", title: "second" };

describe("class edition response scope", () => {
  it("keeps shared reading content, strips tasks without a delivery and preserves the frozen snapshot", () => {
    const visible = issuedCourseMap(map, [old], 1);
    expect(visible.chapters[0].nodes[0].tasks).toEqual([{ id: "a", title: "issued", required: true }]);
    expect(issuedCourseMap(map, [], 1).chapters[0].nodes[0].tasks).toEqual([]);
    expect(map.chapters[0].nodes[0].tasks).toHaveLength(2);
  });

  it("uses the issued title without later requirements and never leaks future tasks into history", () => {
    const current = issuedCourseMap(map, [old, next], 2);
    expect(current.chapters[0].nodes[0].tasks[0]).toStrictEqual({ id: "a", title: "issued" });
    expect(issuedCourseMap(map, [old, next], 1).chapters[0].nodes[0].tasks).toHaveLength(1);
  });

  it("isolates task counts across classes using the very same course edition", async () => {
    const db = { from(table: string) {
      return { select() { return this; }, eq() { return this; }, in() {
        return { data: table === "class_course_editions" ? [{ revision: 1, course_map: map }] : [], error: null };
      }};
    }};
    const result = await readClassCourseCounts(db as unknown as Parameters<typeof readClassCourseCounts>[0], "user", [
      { ...old, courseId: "c", classId: "first" },
      { ...next, revision: 1, courseId: "c", classId: "second" },
    ]);
    expect(result.map(row => row.tasks?.map(task => task.id))).toEqual([["a"], ["b"]]);
  });
});

it("retains prior issued work in the latest reading-only edition without leaking new requirements", () => {
  expect(issuedCourseMap(map,[old],2,2).chapters[0].nodes[0].tasks).toStrictEqual([{id:"a",title:"issued"}]);
  expect(issuedCourseMap(map,[old],2,3).chapters[0].nodes[0].tasks).toEqual([]);
});

it("restores repeated lesson placements and strips private assignment metadata before delivery",async()=>{
  const {classroomCourseRuntime}=await import("../../src/features/course/classroom/courseCatalog");
  const {teachingOrder}=await import("../../src/features/course/classroom/courseMap");
  const runtime=classroomCourseRuntime(map,"room","c",1);
  const first={...runtime.lessons[0],id:"one",chapterId:"chapter",title:"Basics"};
  const second={...first,id:"two",title:"Review",order:1};
  runtime.lessons=[first,second];
  runtime.curriculumCoverages=[{...runtime.curriculumCoverages[0],lessonId:first.id},
    {...runtime.curriculumCoverages[0],id:"later",lessonId:second.id,role:"reinforce"}];
  runtime.curriculumSequences=[{id:"seq",sourceLessonId:first.id,targetLessonId:second.id,courseId:"c"}];
  runtime.assignmentDependencies=[{id:"before",courseId:"c",sourceAssignmentId:"a",targetAssignmentId:"b",strength:"hard"}];
  runtime.assignments[0].estimatedMinutes=35;
  const snapshot={...map,teaching:teachingOrder(runtime)};
  const issued=issuedCourseMap(snapshot,[old],1);
  expect(issued.teaching?.assignments).toEqual([{id:"a",order:0,estimatedMinutes:35}]);
  expect(issued.teaching?.assignmentDependencies).toEqual([]);
  const both=issuedCourseMap(snapshot,[old,{...next,revision:1}],1);
  const restored=classroomCourseRuntime(both,"room","c",1);
  expect(restored.lessons.map(l=>l.title)).toEqual(["Basics","Review"]);
  expect(restored.curriculumCoverages.map(c=>c.role)).toEqual(["introduce","reinforce"]);
  expect(restored.curriculumSequences[0].targetLessonId).toBe(restored.lessons[1].id);
  expect(restored.assignmentDependencies[0]).toMatchObject({sourceAssignmentId:"a",targetAssignmentId:"b",strength:"hard"});
  expect(restored.assignments[0].estimatedMinutes).toBe(35);
});

it.each([true,false])("counts a shared delivery once, required first=%s",async first=>{
  const nodes=[first,!first].map((required,i)=>({
    ...map.chapters[0].nodes[0],id:String(i),
    tasks:[{id:"a",title:"shared",required,completionCriterion:"accepted" as const}],
  }));
  const snapshot={...map,chapters:[{...map.chapters[0],nodes}]};
  const db={from(table:string){
    return {select(){return this;},eq(){return this;},in(){
      return {data:table==="class_course_editions"?[{revision:1,course_map:snapshot}]:[],error:null};
    }};
  }};
  const [summary]=await readClassCourseCounts(db as unknown as Parameters<typeof readClassCourseCounts>[0],
    "user",[{...old,courseId:"course",classId:"class"}]);
  expect(summary.tasks).toEqual([{id:"a",required:true,completionCriterion:"accepted"}]);
  const issued=issuedCourseMap(snapshot,[old],1);
  expect(issued.chapters[0].nodes.map(node=>node.tasks[0].required)).toEqual([first,!first]);
});
