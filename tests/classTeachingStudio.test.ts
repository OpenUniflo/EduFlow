import { expect, it } from "vitest";
import { copyClassDraft } from "../api/_lib/copyClassDraft";
import { emptyCourseAuthoringDraft } from "@/features/course/authoring/courseAuthoringDraft";
import { buildWindingRoute } from "@/features/course/immersive/courseTreeLayout";
import { syntheticAlphaRuntime } from "./fixtures/courses";

import { courseStops } from "@/features/course/classroom/courseStops";
import {
  classStructure,
  classPlane,
} from "@/features/course/classroom/classPlane";
import { cameraForViewport, changeSurface } from "@/features/course/classroom/editorView";
import type { ClassCourseMap } from "@/features/course/classroom/courseMap";

it("isolates the copied course and its chapter order while keeping teacher content intact", () => {
  const original = syntheticAlphaRuntime.course.id;
  const state = emptyCourseAuthoringDraft(original);
  const ch = {
    ...syntheticAlphaRuntime.chapters[0],
    id: "draft-chapter-original",
    title: "draft-chapter-original",
    courseId: original,
  };
  state.addedChapters = [ch];
  state.chapterOrder = [ch.id];
  state.openChapterIds = [ch.id];
  state.addedKnowledgeCandidates=[{id:"draft-source",chapterId:ch.id,title:"Reading",description:"Read"}];
  state.requiredReadings=["draft-source"];
  state.readingSeconds={"draft-source":60};
  const task = {courseId:original,mode:"instruction" as const,requirements:[],description:"Read",
    expectedOutput:"Answer",acceptanceCriteria:["Text"],title:"Practice",order:0};
  state.assignments=[
    {...task,id:"task-one",pointPlacement:{nodeId:"draft-source",required:true},
      outputContract:{outputs:[{id:"draft-source",name:"Note",field:"answer",type:"text"}],references:[]}},
    {...task,id:"task-two",order:1,outputContract:{outputs:[],references:[
      {taskId:"task-one",outputId:"draft-source",input:"answer",required:true}]}},
  ];
  state.pointReferences={shared:{revisionId:"rev-draft-source",title:"Shared",description:"Text",supplement:""}};
  const copy = copyClassDraft(
    { classPointVersion:1, state, previewRuntime: { ...syntheticAlphaRuntime, chapters: [ch], assignments:state.assignments } },
    "copy",
    "duplicate",
  );
  expect(copy.classPointVersion).toBe(1);
  expect(copy.state.openChapterIds).toEqual([copy.previewRuntime.chapters[0].id]);
  const reading=copy.state.addedKnowledgeCandidates[0].id;
  expect(reading).not.toBe("draft-source");
  expect(copy.state.requiredReadings).toEqual([reading]);
  expect(copy.state.readingSeconds).toEqual({[reading]:60});
  expect(copy.state.pointReferences).toEqual(state.pointReferences);
  expect(copy.state.assignments).toEqual(copy.previewRuntime.assignments);
  const [source,target]=copy.previewRuntime.assignments;
  expect(source.id).not.toBe("task-one");
  expect(source.pointPlacement?.nodeId).toBe(reading);
  expect(source.outputContract?.outputs[0].id).toBe("draft-source");
  expect(target.outputContract?.references[0]).toMatchObject({taskId:source.id,outputId:"draft-source"});
  expect(state.assignments[1].outputContract?.references[0].taskId).toBe("task-one");
  expect(copy.state.courseId).toBe("copy");
  expect(copy.state.addedChapters[0].courseId).toBe("copy");
  expect(copy.previewRuntime.chapters[0].id).not.toBe(ch.id);
  expect(copy.previewRuntime.chapters[0].title).toBe(ch.title);
  expect(copy.state.chapterOrder).toEqual([copy.previewRuntime.chapters[0].id]);
  expect(state.chapterOrder).toEqual([ch.id]);
  expect(copy.previewRuntime.course.lifecycle).toBe("draft");
  expect(syntheticAlphaRuntime.course.id).toBe(original);
});

it.each([260, 320, 390, 480, 720])(
  "keeps the same lesson positions across progress states at %i px",
  (width) => {
    const chapter = { chapterId: "first", chapterNumber: 1, chapterTitle: "A" };
    const chapters = [
      chapter,
      { ...chapter, chapterId: "empty", chapterNumber: 2 },
    ];
    const steps = Array.from({ length: 12 }, (_, i) => ({
      ...chapter,
      id: String(i),
      title: String(i),
      status: "ready" as const,
      stateLabel: "",
    }));
    const a = buildWindingRoute(steps, width, chapters, true);
    const b = buildWindingRoute(
      steps.map((s, i) => ({
        ...s,
        status: i === 3 ? ("current" as const) : ("ready" as const),
      })),
      width,
      chapters,
      true,
    );
    expect(a.path).toBe(b.path);
    expect(a.headers.map((h) => h.chapterId)).toEqual(["first", "empty"]);
    for (const step of a.steps) {
      expect(step.x).toBeGreaterThanOrEqual(44);
      expect(step.x).toBeLessThan(width - 44);
    }
  },
);

function practiceMap(): ClassCourseMap {
  const task = { id: "shared", title: "exercise" };
  const node = (id: string) => ({
    id,
    title: id,
    materials: [],
    tasks: [task],
    content: "",
  });
  return {
    title: "test",
    chapters: [
      { id: "first", title: "I", nodes: [node("z"), node("a"), node("c")] },
      { id: "second", title: "II", nodes: [node("b")] },
    ],
    relations: [{ id: "req", source: "z", target: "c" }],
  };
}

it("uses the same unique task stop after its last coverage for every role", () => {
  const course = practiceMap();
  for (const role of ["design", "preview", "learner"] as const) {
    const { steps } = courseStops(course, new Set(["z"]), role);
    expect(steps.map((s) => s.id)).toEqual([
      "z",
      "a",
      "c",
      "b",
      "assignment:shared",
    ]);
    expect(steps.at(-1)).toMatchObject({
      chapterId: "second",
      nodeId: "b",
      kind: "practice",
    });
  }
  const learned = new Set(["z", "a", "c", "b"]);
  expect(
    courseStops(course, learned, "learner", new Map()).steps.at(-1)?.status,
  ).toBe("locked");
  expect(
    courseStops(course, learned, "learner", new Map([["shared", "已通过"]]))
      .current,
  ).toBeUndefined();
  expect(
    courseStops(course, learned, "learner", new Map([["shared", "需修改"]]))
      .current?.taskId,
  ).toBe("shared");
});

it("keeps the edition and position but never carries a detail pane across views", () => {
  const search = new URLSearchParams(
    "student=1&classId=group&revision=5&node=z&task=shared&tasks=1&item=shared&preview=1&focus=z&info=1&canvas=1&receipt=abc",
  );
  const switched = changeSurface(search, "route", true, "z", "shared");
  expect(Object.fromEntries(switched)).toEqual({
    student: "1",
    classId: "group",
    revision: "5",
    view: "route",
    layer: "practice",
    anchor: "z",
    station: "shared",
  });
  expect(search.get("node")).toBe("z");
  expect(changeSurface(switched, "tree", false, "z").has("station")).toBe(
    false,
  );
});

it("keeps the camera across small header changes but refits a resized tree", () => {
  const camera = {
    distance: 820, panX: 53, panY: 122, yaw: 0.4, pitch: 0.1,
    pose: "rotated" as const,
    viewport: { width: 1364, height: 825 },
  };
  expect(cameraForViewport(camera, 1364, 813)).toBe(camera);
  expect(cameraForViewport(camera, 390, 612)).toBeUndefined();
  expect(cameraForViewport(camera, 1364, 420)).toBeUndefined();
  expect(cameraForViewport(undefined, 1364, 825)).toBeUndefined();
});

it("retains the model order of independent cards and reuses the structural plane", async () => {
  const course = practiceMap();
  const key = classStructure(course);
  const geometry = await classPlane("test", key);
  expect(geometry.points.map((p) => p.id)).toEqual(["z", "a", "c", "b"]);
  expect(geometry.points[1].y - geometry.points[0].y).toBeGreaterThan(64);
  expect(geometry.points[3].x - geometry.points[0].x).toBeGreaterThan(184);
  expect(geometry.dependencies.length).toBeGreaterThan(0);
  course.chapters[0].nodes[0].title = "updated";
  expect(await classPlane("test", classStructure(course))).toBe(geometry);
});

it("copies by identity and entity type even when short task IDs match field names or shared IDs", async()=>{
  const {applyCourseAuthoringDraft,saveArticleDraft}=await import("@/features/course/authoring/courseAuthoringDraft");
  const base=syntheticAlphaRuntime;
  const courseId=base.course.id;
  const state=emptyCourseAuthoringDraft(courseId);
  const chapter={...base.chapters[0],id:"a",title:"title"};
  const shared="shared-a";
  state.addedChapters=[chapter];
  state.openChapterIds=["a"];
  state.addedKnowledgeNodeIds=[{nodeId:shared,chapterId:"a"}];
  state.pointReferences={[shared]:{revisionId:"rev-a",title:"Shared",description:"Body",supplement:""}};
  state.addedKnowledgeCandidates=[{id:"draft-a",title:"A",description:"Practice",chapterId:"a"}];
  state.knowledgeChapterOverrides={[shared]:"a"};
  state.readingSeconds={"draft-a":15};
  state.requiredReadings=["draft-a"];
  state.learningNotes={"draft-a":"title"};
  const practice={courseId,mode:"workflow" as const,requirements:[],description:"",expectedOutput:"Text",
    acceptanceCriteria:["Answer"],title:"title",workflowTemplateId:"a",workflowInput:{id:"title",title:"a"}};
  state.assignments=[
    {...practice,id:"a",order:0,pointPlacement:{nodeId:shared,required:true}},
    {...practice,id:"title",order:1,pointPlacement:{nodeId:"draft-a",required:true}},
    {...practice,id:shared,order:2,pointPlacement:{nodeId:shared,required:false}},
  ];
  const article=saveArticleDraft(state,base,{nodeId:"draft-a",title:"title",body:"a"});
  const copy=copyClassDraft({state:article,previewRuntime:applyCourseAuthoringDraft(base,article)},"new-course","Copy");
  const {state:s,previewRuntime:r}=copy;
  const id=s.addedChapters[0].id;
  const point=s.addedKnowledgeCandidates[0].id;
  expect(id).toMatch(/^draft-chapter-/);
  expect(s.addedKnowledgeNodeIds).toEqual([{nodeId:shared,chapterId:id}]);
  expect(s.knowledgeChapterOverrides).toEqual({[shared]:id});
  expect(s.pointReferences).toEqual(state.pointReferences);
  expect(s.readingSeconds).toEqual({[point]:15});
  expect(s.learningNotes).toEqual({[point]:"title"});
  expect(s.assignments?.[0].id).toMatch(/^assignment-/);
  expect(s.assignments?.[0]).toMatchObject({...practice,courseId:"new-course",pointPlacement:{nodeId:shared}});
  expect(s.assignments?.[1].pointPlacement?.nodeId).toBe(point);
  expect(r.assignments).toEqual(s.assignments);
  expect(r.curriculumCoverages).toContainEqual(expect.objectContaining({id:"authoring-coverage:"+shared,nodeId:shared,lessonId:"authoring-lesson:"+id}));
  const material=s.generatedMaterials[0];
  expect(material.id).not.toBe(article.generatedMaterials[0].id);
  expect(r.materialKnowledgeCoverages).toContainEqual(expect.objectContaining({
    id:"authoring-material-coverage:"+material.id+":"+point,nodeId:point,materialId:material.id,segmentId:material.segments[0].id,
  }));
});
