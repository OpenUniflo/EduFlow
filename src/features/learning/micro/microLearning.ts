import type { LearningContent } from "@/shared/content/richText";
import { isNativeMicroInteractionCorrect, validateNativeMicroInteraction, type NativeMicroAnswer, type NativeMicroInteraction } from "@/shared/learning/nativeMicroInteraction";

export type MicroInteraction = NativeMicroInteraction
  | { type:"h5p"; contentRef:string; adapter?:"h5p-standalone"; completionPolicy?:"completed"|"passed" };

export type MicroLearningAnswer = NativeMicroAnswer;
export type H5PResult = { completed:boolean; success?:boolean; score?:number; maxScore?:number };
type H5PVersion = { contentRevision?:number; packageHash?:string; completionPolicy?:"completed"|"passed" };
export type H5PCompletionSubmission = H5PVersion & { kind:"h5p-result"; contentRef:string; eventId:string; result:H5PResult };
export type MicroLearningSubmission = MicroLearningAnswer|H5PCompletionSubmission;
export type H5PContentDescriptor = H5PVersion & { id:string; title:string; contentType:string; libraryName:string; libraryVersion:string; contentUrl:string; completionPolicy:"completed"|"passed" };

// The validator serves developer tools as well. Keep its protocol diagnostics
// out of the editor and publication checklist.
const authoringHint: Partial<Record<NativeMicroInteraction["type"], string>> = {
  choice: "请填写至少两个不同的选项，并指定一个有效答案。",
  "multiple-choice": "请检查选项和正确答案。选项不能重复，答案必须对应已有选项。",
  "fill-blank": "请填写至少一个可接受的答案。",
  ordering: "请在正确顺序中列出每一项，不要遗漏或重复。",
  trace: "请设置至少两个步骤，并指定最早出错的步骤编号。",
  "mini-workflow": "请在执行顺序中列出每个工作流节点，不要遗漏或重复。"
};
export function validateMicroInteraction(interaction:MicroInteraction):string[] {
  if (interaction.type === "h5p") return typeof interaction.contentRef === "string" && interaction.contentRef.trim() &&
    (!interaction.adapter || interaction.adapter === "h5p-standalone") ? [] : ["请选择已导入并支持在此播放的 H5P 互动内容。"];
  return validateNativeMicroInteraction(interaction).map(issue => authoringHint[interaction.type] ??
    (/\p{Script=Han}/u.test(issue) ? issue : "请核对互动练习的内容、选项和完成条件。"));
}

export function isMicroInteractionCorrect(interaction:MicroInteraction, answer:MicroLearningAnswer) {
  if(interaction.type==="h5p") return false;
  return isNativeMicroInteractionCorrect(interaction, answer);
}

export type MicroReviewCursor = { unitId:string; stepId:string };

export function microReviewSteps(path:MicroLearningPath):MicroReviewCursor[] {
  const requiredUnits=path.units.filter((unit)=>unit.required&&unit.steps.length);
  return (requiredUnits.length?requiredUnits:path.units.filter((unit)=>unit.steps.length)).flatMap((unit)=>unit.steps.map((step)=>({unitId:unit.id,stepId:step.id})));
}

export function firstMicroReviewStep(path:MicroLearningPath) {
  return microReviewSteps(path)[0]??null;
}

export function nextMicroReviewStep(path:MicroLearningPath,current:MicroReviewCursor) {
  const steps=microReviewSteps(path); const index=steps.findIndex((item)=>item.unitId===current.unitId&&item.stepId===current.stepId);
  return index>=0?steps[index+1]??null:null;
}

export function previousMicroReviewStep(path:MicroLearningPath,current:MicroReviewCursor) {
  const steps=microReviewSteps(path); const index=steps.findIndex((item)=>item.unitId===current.unitId&&item.stepId===current.stepId);
  return index>0?steps[index-1]:null;
}

export function isMicroReviewSubmissionCorrect(interaction:MicroInteraction|undefined,submission:MicroLearningSubmission|undefined) {
  if(!interaction)return true;
  if(interaction.type!=="h5p")return isMicroInteractionCorrect(interaction,(submission??"") as MicroLearningAnswer);
  if(!submission||typeof submission!=="object"||Array.isArray(submission)||submission.kind!=="h5p-result"||submission.contentRef!==interaction.contentRef)return false;
  return submission.result.completed&&(interaction.completionPolicy!=="passed"||submission.result.success===true);
}

export type MicroStep = {
  id:string;
  kind:"challenge"|"feedback"|"explanation"|"interaction"|"application"|"check"|"summary";
  title:string;
  body:LearningContent;
  interaction?:MicroInteraction;
  successFeedback?:LearningContent;
  retryFeedback?:LearningContent;
  transition?: { nextStepId?:string; retryStepId?:string };
};

export type MicroUnit = {
  id:string;
  pathId:string;
  title:string;
  description?:string;
  position:number;
  estimatedMinutes:number;
  required:boolean;
  steps:MicroStep[];
};

export type MicroLearningPath = {
  classEdition?: boolean;
  revision?: number;
  referenceCourseIds?: string[];
  id:string;
  knowledgeId:string;
  courseId?:string;
  scope:"global"|"course";
  title:string;
  description?:string;
  estimatedMinutes:number;
  mode:"learn"|"review"|"apply"|"transfer";
  required:boolean;
  status:"draft"|"published"|"archived";
  units:MicroUnit[];
};

/** Compatibility alias for non-persistent demo adapters; production uses paths. */
export type MicroLesson = {
  id:string; knowledgeId:string; title:string; estimatedMinutes:number; mode:"learn"|"review"|"apply"|"transfer"; steps:MicroStep[];
};

export type MicroUnitProgress = { unitId:string; pathId:string; status:"not_started"|"in_progress"|"completed"; currentStepId?:string; completedStepIds:string[]; startedAt?:string; completedAt?:string; updatedAt:string };
export type MicroPathProgress = { pathId:string; status:"not_started"|"in_progress"|"completed"; currentUnitId?:string; currentStepId?:string; startedAt?:string; completedAt?:string; updatedAt:string };

/** Only count evidence for steps that are still part of this exact path.
 * A resume cursor or completion of the required units is not a step list. */
export function creditedSteps(path:MicroLearningPath,repository:Pick<MicroLearningRepository,"getUnitProgress">){
  const done=new Set<string>();
  for(const unit of path.units){
    const progress=repository.getUnitProgress(unit.id);
    if(!progress || progress.pathId!==path.id)continue;
    const ids=new Set(progress.completedStepIds);
    for(const step of unit.steps)if(ids.has(step.id))done.add(step.id);
  }
  return done;
}

export interface MicroLearningProvider {
  getLesson(knowledgeId:string, context?:{courseId?:string; coverageRole?:string}):MicroLesson|null;
  listSupportedKnowledgeIds():string[];
}

export type ClassMicroRequest = {classAccessId?:string;contextCourseId:string;expectedRevision:number};
export type ClassMicroScope = Required<ClassMicroRequest>;

export interface MicroLearningRepository extends MicroLearningProvider {
  readClassPath?(owner:string,pathId:string,scope:ClassMicroRequest):Promise<{path:MicroLearningPath;scope:ClassMicroScope}>;
  issuedPoint?(courseId:string,pointId:string):import("@/shared/learning/courseLearnPaths").IssuedMicroPoint|undefined;
  hydrate(userId:string):Promise<void>;
  refreshAvailable?(userId:string):Promise<void>;
  refreshIssued?(userId:string,expected?:readonly {id:string;revision:number}[]):Promise<void>;
  getPath(knowledgeId:string, context?:{courseId?:string; mode?:MicroLearningPath["mode"];pathId?:string}):MicroLearningPath|null;
  listPathsForKnowledge(knowledgeId:string, context?:{mode?:MicroLearningPath["mode"]}):MicroLearningPath[];
  getPathProgress(pathId:string):MicroPathProgress|undefined;
  getUnitProgress(unitId:string):MicroUnitProgress|undefined;
  start(pathId:string, contextCourseId?:string,scope?:ClassMicroScope):Promise<void>;
  resolveH5PContent(pathId:string,unitId:string,stepId:string,contentRef:string,scope?:ClassMicroScope):Promise<H5PContentDescriptor>;
  completeStep(pathId:string, unitId:string, stepId:string, submission?:MicroLearningSubmission,contextCourseId?:string,metadata?:{classAccessId?:string;expectedRevision?:number;visitId?:string;hintSeen?:boolean;choiceId?:string;decisionId?:string;clientDurationMs?:number;actionRunId?:string}):Promise<{correct:boolean; completed:boolean;actionStepIds?:string[]}>;
  subscribe(listener:()=>void):()=>void;
}

export function canCompleteMicroLesson(steps:readonly MicroStep[], completedStepIds:ReadonlySet<string>) {
  return steps.length>0&&steps.every((step)=>completedStepIds.has(step.id));
}

export {createMicroLearningNavigation} from "../../../shared/learning/microNavigation.js";

function safeInternalPath(value:unknown) {
  if(typeof value!=="string"||!value.startsWith("/")||value.startsWith("//"))return null;
  try {
    const base=new URL("https://eduflow.local");
    const target=new URL(value,base);
    return target.origin===base.origin?`${target.pathname}${target.search}${target.hash}`:null;
  } catch { return null; }
}

export function resolveMicroLearningReturnTarget(state:unknown, courseId?:string) {
  const returnTo=state&&typeof state==="object"&&"returnTo" in state?(state as {returnTo?:unknown}).returnTo:undefined;
  return safeInternalPath(returnTo)??(courseId?`/courses/${encodeURIComponent(courseId)}`:"/");
}

/** A revised published Unit may insert teaching before a historical cursor. */
export function resolveMicroResumeStep(unit: MicroUnit, progress: MicroUnitProgress | undefined, currentStepId?: string) {
  const completed = new Set(progress?.completedStepIds ?? []);
  return unit.steps.find((step) => !completed.has(step.id)) ?? unit.steps.find((step) => step.id === currentStepId) ?? unit.steps[0];
}

export type MicroStepPosition = {
  /** 1-based unit and in-unit step position for the current location. */
  unitIndex: number;
  unitCount: number;
  stepIndex: number;
  stepCount: number;
  /** 1-based position in the whole path; all labels count the current step. */
  globalStepIndex: number;
  globalStepCount: number;
};

/**
 * One source for every Micro step label: the current step (never a completed
 * count) in both its Unit and the whole path, from the real ordered step list.
 */
export function microStepPosition(path: MicroLearningPath, unitId: string, stepId: string): MicroStepPosition | null {
  const unitIndex = path.units.findIndex((unit) => unit.id === unitId);
  if (unitIndex < 0) return null;
  const unit = path.units[unitIndex];
  const stepIndex = unit.steps.findIndex((step) => step.id === stepId);
  if (stepIndex < 0) return null;
  return {
    unitIndex: unitIndex + 1,
    unitCount: path.units.length,
    stepIndex: stepIndex + 1,
    stepCount: unit.steps.length,
    globalStepIndex: path.units.slice(0, unitIndex).reduce((sum, item) => sum + item.steps.length, 0) + stepIndex + 1,
    globalStepCount: path.units.reduce((sum, item) => sum + item.steps.length, 0)
  };
}

/** Global current-step label, e.g. 第 2 / 7 步. */
export function microStepPositionLabel(position: MicroStepPosition) {
  return `第 ${position.globalStepIndex} / ${position.globalStepCount} 步`;
}

/** Unit-scoped current-step label, e.g. 第 1 / 2 单元 · 第 2 / 4 步. */
export function microUnitStepPositionLabel(position: MicroStepPosition) {
  return `第 ${position.unitIndex} / ${position.unitCount} 单元 · 第 ${position.stepIndex} / ${position.stepCount} 步`;
}

/** Both scopes from the same position, e.g. 第 2 / 7 步 · 第 1 / 2 单元 · 第 2 / 4 步. */
export function microStepPositionDetailLabel(position: MicroStepPosition) {
  return `${microStepPositionLabel(position)} · ${microUnitStepPositionLabel(position)}`;
}

/**
 * Keeps the step a learner just submitted visible until they explicitly move
 * on. Progress can advance immediately after a successful submission; without
 * this pin the step panel would remount and its success/retry feedback would
 * never be seen (Home inline Micro and the panel share this rule).
 */
export function resolveDisplayedMicroStep(
  path: MicroLearningPath,
  currentUnit: MicroUnit | undefined,
  currentStep: MicroStep | undefined,
  pinned: { unitId: string; stepId: string } | null
) {
  const unit = pinned ? path.units.find((item) => item.id === pinned.unitId) ?? currentUnit : currentUnit;
  const step = unit ? (pinned ? unit.steps.find((item) => item.id === pinned.stepId) : currentStep) : undefined;
  return { unit, step };
}
