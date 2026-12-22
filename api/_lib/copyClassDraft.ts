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
  const remap = new Map<string, string>([[original, courseId]]);
  const register = (id: string, prefix: string) =>
    remap.set(id, prefix + crypto.randomUUID());
  for (const c of state.addedChapters) register(c.id, "draft-chapter-");
  for (const k of state.addedKnowledgeCandidates)
    register(k.id, "draft-knowledge-");
  for (const e of state.addedDependencies) register(e.id, "draft-edge-");
  for (const a of state.assignments ?? []) register(a.id, "assignment-");
  for (const c of state.assignmentCoverages ?? []) register(c.id, "coverage-");
  for (const m of state.generatedMaterials) register(m.id, "material-");
  const tasks = new Map((state.assignments ?? []).map(a=>[a.id,remap.get(a.id)!]));
  // Derived lessons and coverages may embed a chapter/node ID.
  function mapped(value: string) {
    if (remap.has(value)) return remap.get(value)!;
    for (const [old, id] of remap)
      if (value.includes(old)) value = value.split(old).join(id);
    return value;
  }
  function visit(value: unknown, key = ""): unknown {
    if (typeof value === "string")
      return /^(id|.*Id|.*Ids|source|target|requiredReadings|chapterOrder|knowledgeOrder|mergedFrom|splitFrom|knowledgeChapterOverrides)$/.test(
        key,
      )
        ? mapped(value)
        : value;
    // Output IDs and schema fields are local to a task. Only the source
    // assignment crosses this boundary, and only by an exact ID match.
    if (key === "outputContract" && value && typeof value === "object") {
      const contract = value as NonNullable<CourseRuntimeData["assignments"][number]["outputContract"]>;
      return {...contract, references:contract.references.map(link=>({
        ...link,taskId:tasks.get(link.taskId) ?? link.taskId,
      }))};
    }
    if (key === "copiedFrom" || key === "pointReferences") return value;
    if (Array.isArray(value)) return value.map((v) => visit(v, key));
    if (!value || typeof value !== "object") return value;
    if (
      [
        "classPractice",
        "workflowInput",
        "input",
        "expected",
        "outputSchema",
        "inputSchema",
        "guidance",
        "rubric",
        "experience",
      ].includes(key)
    )
      return value;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        remap.get(k) ?? k,
        visit(v, key === "knowledgeChapterOverrides" ? key : k),
      ]),
    );
  }
  const copy = visit({ state, previewRuntime: runtime }) as Payload;
  if(input.classPointVersion===1) copy.classPointVersion=1;
  copy.state.courseInfo = {
    title,
    targetOutcome: runtime.course.targetOutcome ?? "",
  };
  Object.assign(copy.previewRuntime.course, {
    title,
    lifecycle: "draft",
    revision: "draft-1",
  });
  return copy;
}
