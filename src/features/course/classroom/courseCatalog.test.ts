import type { KnowledgeGraph } from "@/features/knowledge/types";
import { describe, expect, it } from "vitest";
import { buildCourseGraphData } from "../runtime/courseRuntime";
import type { ClassCourseMap } from "./courseMap";
import {
  buildClassroomCourseSource,
  classroomArchiveCourseId,
  classroomCourseRuntime,
  classroomCourseState,
  groupStudentDeliveries,
  studentCourseVersions
} from "./courseCatalog";
import type { StudentDelivery } from "./model";

const delivery = (overrides: Partial<StudentDelivery> & Pick<StudentDelivery, "id" | "taskId">): StudentDelivery => ({
  classId: "class-a", courseId: "course-a",
  title: overrides.taskId,
  courseTitle: "数据素养",
  publishedAt: "2026-01-01T00:00:00.000Z",
  className: "一班",
  revision: 1,
  started: false,
  latest: null,
  ...overrides
});

const map: ClassCourseMap = {
  title: "数据素养",
  relations: [{ id: "edge-1", source: "k1", target: "k2" }],
  chapters: [
    {
      id: "ch1",
      title: "第一章",
      nodes: [
        {
          id: "k1",
          title: "读取数据",
          content: "从表格读取一行。",
          tasks: [{ id: "task-1", title: "读取并提交" }],
          materials: [{ id: "material-1", title: "数据表", content: "列名与类型说明", version: 3 }]
        },
        { id: "k2", title: "校验数据", content: "检查空值。", tasks: [], materials: [] }
      ]
    }
  ]
};

const issuedGraph: KnowledgeGraph = {
  nodes: map.chapters[0].nodes.map(n => ({
    id: n.id, title: n.title, description: n.content, type: "procedural", scope: "user", ownerId: "author",
    currentRevisionId: n.id + "-r1", status: "active", masteryCriteria: [], provenance: [],
  })),
  edges: [{id: "edge-1", source: "k1", target: "k2", relation: "prerequisite", strength: "hard", reason: ""}],
  revisions: [],
};
describe("class Course catalog", () => {
  it("groups versions by class and course without merging another class", () => {
    const rows = [
      delivery({ id: "new", taskId: "task-1", revision: 2, publishedAt: "2026-02-01T00:00:00.000Z" }),
      delivery({ id: "old", taskId: "task-1", revision: 1, publishedAt: "2026-01-01T00:00:00.000Z" }),
      delivery({ id: "other-class", classId: "class-b", taskId: "task-1", revision: 2 }),
      delivery({ id: "other-course", courseId: "course-b", taskId: "task-9" })
    ];
    const groups = groupStudentDeliveries(rows);
    expect(groups).toHaveLength(3);
    const main = groups.find((group) => group.classId === "class-a" && group.courseId === "course-a");
    expect(main?.deliveryId).toBe("new");
    expect(main?.revision).toBe(2);
    expect(main?.deliveries.map((row) => row.id)).toEqual(["new", "old"]);
    expect(main?.taskCount).toBe(1);
    expect(groups.find((group) => group.classId === "class-b")?.deliveryId).toBe("other-class");
  });

  it("keeps every issued revision available from the version selector", () => {
    const rows = [
      delivery({ id: "new", taskId: "task-1", revision: 2 }),
      delivery({ id: "old", taskId: "task-1", revision: 1 }),
      delivery({ id: "old-2", taskId: "task-2", revision: 1 })
    ];
    expect(studentCourseVersions(rows)).toEqual([
      { revision: 2, deliveryId: "new", deliveredAt: "2026-01-01T00:00:00.000Z", taskCount: 1 },
      { revision: 1, deliveryId: "old-2", deliveredAt: "2026-01-01T00:00:00.000Z", taskCount: 2 }
    ]);
  });

  it("projects only released map facts into the ordinary Course runtime", () => {
    const runtime = classroomCourseRuntime(map, "class-a", "course-a", 2);
    const graph = buildClassroomCourseSource({
      map, classId: "class-a", courseId: "course-a", className: "一班", revision: 2,
      deliveryId: "new", owner: "student-a", graph: issuedGraph, statuses: [{nodeId: "k1", status: "mastered"}],
      deliveries: [delivery({ id: "new", taskId: "task-1", revision: 2 })],
      openDelivery: () => undefined
    }).graph;
    const graphData = buildCourseGraphData(runtime, undefined, graph, []);
    expect(graphData.knowledgeNodes.map((node) => node.id)).toEqual(["k1", "k2"]);
    expect(graphData.knowledgeEdges.map((edge) => edge.id)).toEqual(["edge-1"]);
    expect(graphData.knowledgeNodes[0].materialContexts[0].materialTitle).toBe("数据表");
    expect(runtime.materials[0].segments[0].content?.lead).toBe("列名与类型说明");
    expect(runtime.curriculumCoverages.map((coverage) => coverage.nodeId)).toEqual(["k1", "k2"]);
    expect(runtime.assignments.map((assignment) => assignment.id)).toEqual(["task-1"]);
  });

  it("maps the selected issue and returned deliveries to real task states", () => {
    const rows = [
      delivery({ id: "new", taskId: "task-1", revision: 2, started: true }),
      delivery({
        id: "old", taskId: "task-1", revision: 1,
        latest: {
          id: "receipt", created_at: "2026-01-02T00:00:00.000Z", status: "needs_revision",
          feedback: "再改一次", metrics: { runs: 1, cases: 1, tokens: 0, missingReceipts: 0, calls: 0, medianMs: 10 }
        }
      })
    ];
    const state = classroomCourseState(map, rows, "student-a", 2);
    expect(state.assignmentStates["task-1"]).toMatchObject({ status: "started", assignmentId: "task-1" });
    const source = buildClassroomCourseSource({
      map, classId: "class-a", courseId: "course-a", className: "一班", revision: 2,
      deliveryId: "new", owner: "student-a", graph: issuedGraph, statuses: [],
      deliveries: rows, openDelivery: () => undefined
    });
    expect(source.currentDelivery("task-1")?.id).toBe("new");
    expect(source.deliveriesForTask("task-1").map((row) => row.id)).toEqual(["new", "old"]);
  });

  it("uses only authorized knowledge identities and real learner statuses", () => {
    const source = buildClassroomCourseSource({
      map, classId: "class-a", courseId: "course-a", className: "A", revision: 1,
      deliveryId: "issued", owner: "student", graph: {nodes: [], revisions: [], edges: []},
      statuses: [], deliveries: [
        delivery({id: "other", classId: "class-b", taskId: "task-1"}),
        delivery({id: "another-round", taskId: "task-1", revision: 2})
      ], openDelivery: () => undefined,
    });
    expect(source.graph.nodes).toEqual([]);
    expect(source.graph.edges).toEqual([]);
    expect(source.learnedNodeIds.size).toBe(0);
    expect(source.currentDelivery("task-1")).toBeUndefined();
    expect(source.deliveriesForTask("task-1").map(d => d.id)).toEqual(["another-round"]);
  });

  it("uses a class-scoped archive id so the same course in two classes cannot collide", () => {
    expect(classroomArchiveCourseId("class-a", "course-a"))
      .not.toBe(classroomArchiveCourseId("class-b", "course-a"));
  });
});

it("resolves current round independently of the URL and supports explicit history",()=>{
  const rows=[
    delivery({id:"past",taskId:"task-1",roundNumber:1,started:true}),
    delivery({id:"current",taskId:"task-1",roundNumber:2})
  ];
  let opened="";
  const source=buildClassroomCourseSource({map,classId:"class-a",courseId:"course-a",className:"一班",revision:1,deliveryId:"past",
    owner:"student",graph:issuedGraph,statuses:[],deliveries:rows,openDelivery:id=>{opened=id;}});
  source.openTask("task-1");
  expect(opened).toBe("current");
  source.openTask("task-1","past");
  expect(opened).toBe("past");
  expect(source.currentDelivery("task-1")?.id).toBe("current");
});

it("preserves the active assignment when only a sibling task gets a newer edition",()=>{
  const rows=[delivery({id:"a",taskId:"task-1",started:true}),delivery({id:"b",taskId:"task-2",revision:2,publishedAt:"2026-01-02T00:00:00Z"})];
  expect(classroomCourseState(map,rows,"student",2).assignmentStates["task-1"].status).toBe("started");
});

it("opens a reading-only release in its own class without inventing work", () => {
  const issued = delivery({id:"task",taskId:"task-1"});
  const grant = {id:"access-first", courseId:issued.courseId, classId:issued.classId,
    courseTitle:issued.courseTitle, className:issued.className, revision:2, publishedAt:"2026-02-01"};
  const other = {...grant, id:"access-other", classId:"class-b"};
  const groups = groupStudentDeliveries([issued], [grant,other]);
  expect(groups.find(g=>g.classId===other.classId)).toMatchObject({deliveryId:other.id, deliveries:[],taskCount:0});
  expect(studentCourseVersions([issued],[grant]).map(v=>v.deliveryId)).toEqual([grant.id,issued.id]);
});
