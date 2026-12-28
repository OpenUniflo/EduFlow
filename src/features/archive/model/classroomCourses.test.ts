import { describe, expect, it } from "vitest";
import { groupStudentDeliveries } from "@/features/course/classroom/courseCatalog";
import type { StudentDelivery } from "@/features/course/classroom/model";
import { searchArchive, type ArchiveModel } from "./atlasModel";
import { archivePointContext, classroomArchiveCourses } from "./classroomCourses";

const delivery = (id: string, classId: string, className: string): StudentDelivery => ({
  id,
  courseId: "course-a",
  taskId: `task-${id}`,
  classId,
  title: `任务 ${id}`,
  courseTitle: "数据素养",
  publishedAt: "2026-02-01T00:00:00.000Z",
  className,
  revision: 2,
  started: false,
  latest: null
});

function emptyModel(courses: ArchiveModel["courses"]): ArchiveModel {
  return {
    nodes: [],
    edges: [],
    nodeById: new Map(),
    mineNodeIds: new Set(),
    courses,
    stats: { totalNodes: 0, totalEdges: 0, mine: 0, learned: 0, learning: 0, practicing: 0, mastered: 0, weekDays: 0 },
    hasLearningHistory: false
  };
}

describe("class Courses on the map", () => {
  it("keeps the same Course from two classes distinct and searchable by class", () => {
    const classes = groupStudentDeliveries([
      delivery("one", "class-1", "一班"),
      delivery("two", "class-2", "二班")
    ]);
    const courses = classroomArchiveCourses(classes, [
      { classId: "class-1", courseId: "course-a", revision: 2, chapterCount: 2, knowledgeCount: 8, learnedCount: 4 },
      { classId: "class-2", courseId: "course-a", revision: 2, chapterCount: 2, knowledgeCount: 8, learnedCount: 2 }
    ]);
    expect(new Set(courses.map((course) => course.id))).toEqual(new Set(["class:class-1:course-a", "class:class-2:course-a"]));
    expect(courses.find((course) => course.classroom?.classId === "class-1")).toMatchObject({
      title: "数据素养",
      progress: 50,
      chapterCount: 2,
      assignmentCount: 1,
      classroom: { deliveryId: "one", className: "一班", revision: 2 }
    });
    const results = searchArchive(emptyModel(courses), "二班");
    expect(results?.courses.total).toBe(1);
    expect(results?.courses.items[0]?.course.classroom?.deliveryId).toBe("two");
  });
});

it("links one private identity to the right course revisions and independent progress",async()=>{
  const {classroomPointEntries}=await import("./classroomCourses");
  const grants=[delivery("first","a","Alpha"),{...delivery("second","b","Beta"),revision:4}];
  const counts=grants.map((item,i)=>({...item,chapterCount:1,knowledgeCount:1,learnedCount:i,
    points:{learned:i?["n"]:[],optional:[],learning:[],pending:i?[]:["n"]}}));
  const courses=classroomArchiveCourses(groupStudentDeliveries([],grants),counts);
  const points=grants.map(item=>({...item,id:"n",revisionId:"r",title:"Point",description:"",type:"conceptual" as const,authored:false}));
  const rows=classroomPointEntries(points,courses,counts);
  expect(rows[0]).toMatchObject({label:expect.stringContaining("Alpha · v2 · 待发放"),path:"/classwork/first/course?point=n"});
  expect(rows[1]).toMatchObject({label:expect.stringContaining("Beta · v4 · 已完成"),path:"/classwork/second/course?point=n"});
  expect(classroomPointEntries([{...points[0],revision:4}],courses,counts)).toEqual([]);
  const node={id:"n",scope:"user" as const,courseContexts:[]};
  // Two grants for one course are separate destinations, not two courses.
  expect(archivePointContext(node,courses,points,counts)).toMatchObject({
    scope:"班级课程 · 获发课程的师生可见",courseCount:1,
  });
  const separate=[grants[0],{...grants[1],courseId:"course-b"}];
  const catalog=classroomArchiveCourses(groupStudentDeliveries([],separate),[]);
  const contexts=[points[0],{...points[1],courseId:"course-b"}];
  expect(archivePointContext(node,catalog,contexts).courseCount).toBe(2);
  expect(archivePointContext(node,catalog,contexts.slice(1)).courseCount).toBe(1);
  expect(archivePointContext(node,catalog,[]).courseCount).toBe(0);
});

it("keeps global points discoverable while showing only granted course contexts",async()=>{
  const {classroomPointEntries}=await import("./classroomCourses");
  const grants=[delivery("grant1","a","Alpha"),delivery("grant2","b","Beta")];
  const counts=grants.map((item,i)=>({...item,chapterCount:1,knowledgeCount:1,learnedCount:1-i,
    points:{references:["shared"],learned:i?[]:["shared"],optional:[],learning:i?["shared"]:[],pending:[],awaitingReview:i?["shared"]:[]}}));
  const courses=classroomArchiveCourses(groupStudentDeliveries([],grants),counts);
  const entries=classroomPointEntries([],courses,counts,"shared");
  expect(entries).toHaveLength(2);
  expect(entries[0].label).toContain("Alpha · v2 · 已完成");
  expect(entries[1].label).toContain("Beta · v2 · 待评价");
  expect(classroomPointEntries([],courses,counts.slice(1),"shared")).toEqual([entries[1]]);
  expect(classroomPointEntries([],courses,counts,"other")).toEqual([]);
  const node={id:"shared",scope:"global" as const,courseContexts:[]};
  expect(archivePointContext(node,courses,[],counts)).toMatchObject({scope:"公开可见",courseCount:1});
  expect(archivePointContext(node,courses,[],[]).courseCount).toBe(0);
});

it("A74 opens recovery only for the author and retains the original point ID",async()=>{
  const {classroomPointEntries}=await import("./classroomCourses");
  const removed={id:"private&1",courseId:"a",revisionId:"r2",revision:2,classId:null,
    title:"Draft",description:"Body",type:"conceptual" as const,detached:true,authored:true,draft:true};
  expect(classroomPointEntries([removed],[],[])[0].path).toBe("/teaching/courses/a?recover=private%261");
  expect(classroomPointEntries([{...removed,authored:false}],[],[])).toEqual([]);
  expect(archivePointContext({...removed,scope:"user",courseContexts:[]},[],[removed]))
    .toMatchObject({scope:"我的学习点 · 仅本人可编辑",courseCount:0});
});
