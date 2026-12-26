import type { CourseAuthoringDraftState } from "../../src/features/course/authoring/courseAuthoringDraft.js";
import type { CourseRuntimeData } from "../../src/features/course/runtime/courseRuntime.js";

// Class courses have an empty base curriculum. Copy its private authoring overlay,
// preserving shared graph IDs, external material references, templates and case values.
type Payload = {
  classPointVersion?:1;
  state: CourseAuthoringDraftState;
  previewRuntime: CourseRuntimeData;
};
export function copyClassDraft(
  input: Payload,
  courseId: string,
  title: string,
) {
  const { state, previewRuntime: runtime } = structuredClone(input);
  const original = state.courseId;
  if (!original || runtime.course.id !== original)
    throw Error("课程草稿不完整");
  // A chapter, a task and a shared point can have the same ID. Only rewrite
  // references in their own namespace. Never search arbitrary text for IDs.
  function replacements(rows: readonly {id:string}[], prefix:string) {
    const ids = new Map(rows.map(row => [row.id, prefix + crypto.randomUUID()]));
    return (id:string) => ids.get(id) ?? id;
  }
  const chapter = replacements(state.addedChapters, "draft-chapter-");
  const point = replacements(state.addedKnowledgeCandidates, "draft-knowledge-");
  const edge = replacements(state.addedDependencies, "draft-edge-");
  const task = replacements(state.assignments ?? [], "assignment-");
  const coverage = replacements(state.assignmentCoverages ?? [], "coverage-");
  const material = replacements(state.generatedMaterials, "material-");
  const course = (id:string) => id === original ? courseId : id;
  const rekey = <T>(record:Record<string,T>, rename:(key:string)=>string) =>
    Object.fromEntries(Object.entries(record).map(([id,value])=>[rename(id),value]));

  // Resolve derived identities from the owning rows, including IDs with colons.
  const lessons = new Map(state.addedChapters.map(({id})=>
    ["authoring-lesson:"+id,"authoring-lesson:"+chapter(id)]));
  const lesson = (id:string) => lessons.get(id) ?? id;
  const segments = new Map<string, Map<string,string>>();
  for (const item of state.generatedMaterials) {
    segments.set(item.id,new Map(item.segments.map(({id})=>[id,
      id.startsWith(item.id+"-") ? material(item.id)+id.slice(item.id.length) : id])));
  }
  function linkMaterial(row:{materialId?:string;segmentId?:string}) {
    if (!row.materialId) return;
    if (row.segmentId) row.segmentId = segments.get(row.materialId)?.get(row.segmentId) ?? row.segmentId;
    row.materialId = material(row.materialId);
  }

  for(const link of state.practiceLinks??[]){
    link.pointId=point(link.pointId);
    link.taskId=task(link.taskId);
  }
  state.courseId = courseId;
  state.chapterOrder = state.chapterOrder.map(chapter);
  state.removedChapterIds = state.removedChapterIds.map(chapter);
  state.chapterUpdates = rekey(state.chapterUpdates, chapter);
  if (state.openChapterIds) state.openChapterIds = state.openChapterIds.map(chapter);
  for (const row of [...state.addedChapters,...runtime.chapters]) {
    row.id = chapter(row.id);
    row.courseId = course(row.courseId);
  }
  for (const row of state.addedKnowledgeCandidates) {
    row.id = point(row.id);
    row.chapterId = chapter(row.chapterId);
    if (row.splitFrom) row.splitFrom = point(row.splitFrom);
    if (row.mergedFrom) row.mergedFrom = row.mergedFrom.map(point);
  }
  for (const row of state.addedKnowledgeNodeIds) row.chapterId = chapter(row.chapterId);
  state.knowledgeChapterOverrides = Object.fromEntries(Object.entries(state.knowledgeChapterOverrides)
    .map(([id,value])=>[point(id),chapter(value)]));
  state.manualNodePositions = rekey(state.manualNodePositions,point);
  state.removedKnowledgeNodeIds = state.removedKnowledgeNodeIds.map(point);
  if (state.knowledgeOrder) state.knowledgeOrder = state.knowledgeOrder.map(point);
  if (state.requiredReadings) state.requiredReadings = state.requiredReadings.map(point);
  if (state.readingSeconds) state.readingSeconds = rekey(state.readingSeconds,point);
  if (state.learningNotes) state.learningNotes = rekey(state.learningNotes,point);
  for (const path of state.microPaths ?? []) {
    if (path.courseId !== original || path.scope !== "course") continue;
    path.courseId = courseId;
    path.knowledgeId = point(path.knowledgeId);
  }
  state.removedDependencyIds = state.removedDependencyIds.map(edge);
  for (const row of state.addedDependencies) {
    row.id = edge(row.id);
    row.source = point(row.source);
    row.target = point(row.target);
    if (row.relation==="prerequisite" && row.teachingExcludedCourseIds)
      row.teachingExcludedCourseIds = row.teachingExcludedCourseIds.map(course);
    for (const source of row.provenance ?? []) {
      if (source.courseId) source.courseId = course(source.courseId);
      if (source.sourceType==="course") source.sourceId = course(source.sourceId);
    }
  }
  if (state.materialVersions) state.materialVersions = rekey(state.materialVersions,material);
  for (const link of [...state.addedLinks,...state.removedLinks]) {
    link.nodeId = point(link.nodeId);
    linkMaterial(link);
  }
  for (const item of [...state.generatedMaterials,...runtime.materials]) {
    for (const segment of item.segments)
      segment.id = segments.get(item.id)?.get(segment.id) ?? segment.id;
    item.id = material(item.id);
    item.courseId = course(item.courseId);
  }
  for (const row of runtime.materialKnowledgeCoverages) {
    const derived = row.id === "authoring-material-coverage:"+row.materialId+":"+row.nodeId;
    linkMaterial(row);
    row.nodeId = point(row.nodeId);
    if (derived) row.id = "authoring-material-coverage:"+row.materialId+":"+row.nodeId;
  }
  for (const row of [...(state.assignments ?? []),...runtime.assignments]) {
    row.id = task(row.id);
    row.courseId = course(row.courseId);
    if (row.pointPlacement) row.pointPlacement.nodeId = point(row.pointPlacement.nodeId);
    if (row.routePresentation) linkMaterial(row.routePresentation);
    for (const link of row.outputContract?.references ?? []) {
      link.taskId = task(link.taskId);
      for(const candidate of link.alternatives??[])candidate.taskId=task(candidate.taskId);
    }
  }
  for (const row of [...(state.assignmentCoverages ?? []),...runtime.assignmentCoverages]) {
    row.id = coverage(row.id);
    row.assignmentId = task(row.assignmentId);
    row.nodeId = point(row.nodeId);
  }
  for (const row of runtime.assignmentDependencies) {
    row.courseId = course(row.courseId);
    row.sourceAssignmentId = task(row.sourceAssignmentId);
    row.targetAssignmentId = task(row.targetAssignmentId);
  }
  for (const row of runtime.lessons) {
    row.id = lesson(row.id);
    row.chapterId = chapter(row.chapterId);
    row.courseId = course(row.courseId);
  }
  for (const row of runtime.curriculumCoverages) {
    if (row.id === "authoring-coverage:"+row.nodeId) row.id = "authoring-coverage:"+point(row.nodeId);
    row.nodeId = point(row.nodeId);
    row.lessonId = lesson(row.lessonId);
    row.courseId = course(row.courseId);
  }
  for (const row of runtime.curriculumSequences) {
    row.courseId = course(row.courseId);
    row.sourceLessonId = lesson(row.sourceLessonId);
    row.targetLessonId = lesson(row.targetLessonId);
  }
  for (const row of runtime.chapterOutcomes) {
    row.chapterId = chapter(row.chapterId);
    row.courseId = course(row.courseId);
  }
  for (const row of runtime.assignmentOutcomeCompositions) row.assignmentId = task(row.assignmentId);
  for (const row of runtime.finalProjects) row.courseId = course(row.courseId);
  for (const row of runtime.targetKnowledge ?? []) {
    row.courseId = course(row.courseId);
    row.nodeId = point(row.nodeId);
  }
  runtime.curriculum.courseId = courseId;
  runtime.curriculum.id = courseId+":curriculum";
  state.courseInfo = {title,targetOutcome:runtime.course.targetOutcome ?? ""};
  Object.assign(runtime.course,{id:courseId,title,lifecycle:"draft",revision:"draft-1"});
  return {state,previewRuntime:runtime,...(input.classPointVersion===1 ? {classPointVersion:1 as const} : {})};
}
