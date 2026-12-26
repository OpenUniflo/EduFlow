import {selectCourseLearnPath,type IssuedMicroPoint} from "@/shared/learning/courseLearnPaths";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {MicroPendingError,sendVersionedMicro} from "./microOutbox";
import { apiRequest } from "@/shared/api/apiClient";
import { advanceKnowledgeState, stateForLearningEvent } from "@/features/learning/state/learningState";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import { publishedH5p } from "@/shared/browser/publishedCatalog";
import { browserFirstRelease } from "@/shared/browser/release";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { isMicroReviewSubmissionCorrect, type ClassMicroScope, type ClassMicroRequest, type H5PContentDescriptor, type MicroLearningPath, type MicroLearningRepository, type MicroLearningSubmission, type MicroPathProgress, type MicroUnitProgress } from "./microLearning";

type Payload = { issued?:IssuedMicroPoint[]; viewer?:string|null; paths: MicroLearningPath[]; pathProgress: MicroPathProgress[]; unitProgress: MicroUnitProgress[] };

export class ApiMicroLearningRepository implements MicroLearningRepository {
  private paths: MicroLearningPath[] = [];
  private issued=new Map<string,IssuedMicroPoint>();
  issuedPoint(courseId:string,pointId:string) {return this.issued.get(JSON.stringify([courseId,pointId]));}
  private pathProgress = new Map<string, MicroPathProgress>();
  private unitProgress = new Map<string, MicroUnitProgress>();
  private userId: string | undefined;
  private sessionGeneration=0;
  private loadGeneration=0;
  private listeners = new Set<() => void>();
  private pendingAttempts = new Map<string, string>();

  async hydrate(userId?: string, snapshot?: Pick<Payload, "paths">) {
    if(this.userId!==userId) {
      this.sessionGeneration++;
      this.pendingAttempts.clear();
      this.pathProgress.clear();
      this.unitProgress.clear();
      this.paths=[];
      this.issued.clear();
    }
    const load=++this.loadGeneration;
    this.userId = userId;
    const local = snapshot && userId ? await readAccountData<Pick<Payload, "pathProgress" | "unitProgress">>(userId, "micro-progress") : undefined;
    const result:Payload = snapshot ? { paths: snapshot.paths, pathProgress: local?.pathProgress ?? [], unitProgress: local?.unitProgress ?? [] } : await apiRequest<Payload>("/api/micro");
    if (load!==this.loadGeneration || this.userId !== userId) return;
    if(result.viewer!==undefined && result.viewer!==(userId??null))throw Error("学习账号已切换，请重新载入。");
    this.paths = result.paths;
    this.issued=new Map(result.issued?.map(point=>[JSON.stringify([point.courseId,point.pointId]),point]));
    this.pathProgress = new Map(result.pathProgress.map((progress) => [progress.pathId, progress]));
    this.unitProgress = new Map(result.unitProgress.map((progress) => [progress.unitId, progress]));
    this.emit();
  }

  private refreshing?:{account:string;pending:Promise<void>};
  /** The owner can refresh ordinary cards without changing the active session.
   * A render containing several activities issues just one authenticated read. */
  async refreshAvailable(owner:string){
    if(this.userId!==owner || browserFirstRelease)return;
    if(this.refreshing?.account===owner)return this.refreshing.pending;
    const pending=this.hydrate(owner);
    this.refreshing={account:owner,pending};
    try{await pending;}finally{if(this.refreshing?.pending===pending)this.refreshing=undefined;}
  }

  async refreshIssued(owner:string,expected?:readonly {id:string;revision:number}[]) {
    if(this.userId!==owner || browserFirstRelease)return;
    if(expected ? expected.every(({id,revision})=>this.paths.some(path=>path.id===id && path.revision===revision)) :
      !this.paths.some(path=>path.classEdition))return;
    const load=this.loadGeneration+1;
    try {
      await this.hydrate(owner);
    } catch(error) {
      if(this.userId!==owner || this.loadGeneration!==load)return;
      this.paths=this.paths.filter(path=>!path.classEdition);
      this.emit();
      throw error;
    }
  }

  listPathsForKnowledge(knowledgeId: string, context: { mode?: MicroLearningPath["mode"] } = {}) {
    return this.paths.filter((path) => path.knowledgeId === knowledgeId && (!context.mode || path.mode === context.mode));
  }

  getPath(knowledgeId: string, context: { courseId?: string; mode?: MicroLearningPath["mode"]; pathId?: string } = {}) {
    const compatible = this.paths.filter((path) => path.knowledgeId === knowledgeId && (!context.mode || path.mode === context.mode));
    const issued=context.courseId && (!context.mode || context.mode==="learn")
      ? this.issuedPoint(context.courseId,knowledgeId):undefined;
    if(issued && !(context.pathId && compatible.some(path=>path.id===context.pathId && path.classEdition))){
      const scope=selectCourseLearnPath(compatible,issued.courseId,()=>false,context.pathId,issued);
      const selected=context.pathId??scope.asset?.pathId;
      return scope.visible.find(path=>path.id===selected)??null;
    }
    if (context.pathId) {
      if (context.courseId) return compatible.find(path => path.id === context.pathId && (path.courseId === context.courseId || path.referenceCourseIds?.includes(context.courseId!) || (!path.courseId && path.scope === "global"))) ?? null;
      return compatible.find(path => path.id === context.pathId) ?? null;
    }
    const inCourse = compatible.filter(path => !path.classEdition && path.courseId === context.courseId);
    const referenced = compatible.filter(path => context.courseId && path.referenceCourseIds?.includes(context.courseId));
    const global = compatible.filter(path => !path.courseId && path.scope === "global");
    const ordered = [...inCourse, ...referenced, ...global];
    return ordered.find(path => path.required) ?? ordered[0] ?? null;
  }

  getLesson(knowledgeId: string, context: { courseId?: string; coverageRole?: string } = {}) {
    const path = this.getPath(knowledgeId, { courseId: context.courseId, mode: "learn" });
    return path ? { id: path.id, knowledgeId: path.knowledgeId, title: path.title, estimatedMinutes: path.estimatedMinutes, mode: path.mode, steps: path.units.flatMap((unit) => unit.steps) } : null;
  }

  browserKnowledgeProjection(): UserKnowledgeRecord[] {
    const records = new Map<string, UserKnowledgeRecord>();
    for (const path of this.paths) {
      if (path.mode !== "learn") continue;
      const progress = this.pathProgress.get(path.id);
      if (!progress) continue;
      const previous = records.get(path.knowledgeId);
      const status = stateForLearningEvent(progress.status === "completed" ? "learn_path_completed" : "start_knowledge");
      records.set(path.knowledgeId, {
        nodeId: path.knowledgeId, status: advanceKnowledgeState(previous?.status, status),
        updatedAt: !previous?.updatedAt || progress.updatedAt > previous.updatedAt ? progress.updatedAt : previous.updatedAt,
      });
    }
    return [...records.values()];
  }

  listSupportedKnowledgeIds() { return Array.from(new Set(this.paths.map((path) => path.knowledgeId))); }

  getPathProgress(pathId: string) { return this.pathProgress.get(pathId); }
  getUnitProgress(unitId: string) { return this.unitProgress.get(unitId); }

  resetAuthenticatedState() {
    this.sessionGeneration++;
    this.loadGeneration++;
    this.userId = undefined;
    this.paths=[];
    this.issued.clear();
    this.pathProgress.clear();
    this.unitProgress.clear();
    this.pendingAttempts.clear();
    this.refreshing=undefined;
    this.emit();
  }

  // Never mix one class's authorized path into the general directory.
  async readClassPath(owner:string,pathId:string,scope:ClassMicroRequest) {
    const session=this.sessionGeneration;
    if(!coursePreviewEnabled || this.userId!==owner || browserFirstRelease)throw Error("请从获准的班级课程打开小练习。");
    const result=await apiRequest<{viewer:string;path:MicroLearningPath;classAccessId:string}>("/api/micro",{
      method:"POST",body:JSON.stringify({action:"read-class-path",pathId,expectedUserId:owner,...scope})
    });
    if(this.sessionGeneration!==session || result.viewer!==owner || result.path.id!==pathId ||
      !result.classAccessId || scope.classAccessId && scope.classAccessId!==result.classAccessId ||
      result.path.revision!==scope.expectedRevision)throw Error("班级发放的版本已变更，请重新打开。");
    return {path:result.path,scope:{...scope,classAccessId:result.classAccessId}};
  }

  async start(pathId: string, contextCourseId?: string,scope?:ClassMicroScope) {
    const session=this.sessionGeneration;
    if (!this.userId || browserFirstRelease) {
      const owner = this.userId;
      const path = this.paths.find((item) => item.id === pathId);
      if (!path || this.pathProgress.has(pathId)) return;
      const firstUnit = path.units[0]; const firstStep = firstUnit?.steps[0]; const now = new Date().toISOString();
      this.pathProgress.set(pathId, { pathId, status: "in_progress", currentUnitId: firstUnit?.id, currentStepId: firstStep?.id, startedAt: now, updatedAt: now });
      await this.saveBrowserProgress(owner, pathId);
      if (session !== this.sessionGeneration) return;
      this.emit();
      return;
    }
    const expectedRevision=scope?.expectedRevision??this.paths.find(path=>path.id===pathId)?.revision;
    const result = await apiRequest<{ progress: MicroPathProgress }>("/api/micro", { method: "POST", body: JSON.stringify({ action: "start", pathId, contextCourseId, classAccessId:scope?.classAccessId, expectedRevision, expectedUserId:this.userId }) });
    if(session!==this.sessionGeneration) return;
    this.pathProgress.set(pathId, result.progress);
    const current=this.paths.find(path=>path.id===pathId);
    if(!scope && current)for(const point of this.issued.values())for(const fact of point.paths)
      if(fact.available && fact.id===pathId && fact.revision===current.revision)fact.started=true;
    this.emit();
  }

  async resolveH5PContent(pathId:string,unitId:string,stepId:string,contentRef:string,scope?:ClassMicroScope) {
    if (browserFirstRelease) {
      const descriptor = publishedH5p(pathId, unitId, stepId, contentRef);
      if (!descriptor) throw new Error("该互动活动尚未随课程发布。");
      return descriptor;
    }
    return apiRequest<H5PContentDescriptor>("/api/micro",{method:"POST",body:JSON.stringify({action:"resolve-h5p",pathId,unitId,stepId,contentRef,...(scope?{...scope,expectedUserId:this.userId}:{})})});
  }

  private async saveBrowserProgress(owner: string | undefined, pathId: string) {
    if (!browserFirstRelease || !owner) return;
    const pathProgress = this.pathProgress.get(pathId);
    if (!pathProgress) return;
    const units = [...this.unitProgress.values()].filter((entry) => entry.pathId === pathId);
    await updateAccountData<Pick<Payload, "pathProgress" | "unitProgress">>(owner, "micro-progress", (current) => ({
      pathProgress: [...(current?.pathProgress ?? []).filter((entry) => entry.pathId !== pathId), pathProgress],
      unitProgress: [...(current?.unitProgress ?? []).filter((entry) => entry.pathId !== pathId), ...units],
    }));
  }

  async completeStep(pathId: string, unitId: string, stepId: string, submission?: MicroLearningSubmission,contextCourseId?:string,metadata?:{classAccessId?:string;expectedRevision?:number;visitId?:string;hintSeen?:boolean;choiceId?:string;decisionId?:string;clientDurationMs?:number;actionRunId?:string}) {
    const session=this.sessionGeneration;
    const expectedRevision=metadata?.expectedRevision??this.paths.find(path=>path.id===pathId)?.revision;
    const identity = JSON.stringify([this.userId,pathId,expectedRevision,unitId,stepId,submission,contextCourseId,metadata?.classAccessId,metadata?.decisionId,metadata?.choiceId,metadata?.visitId,metadata?.actionRunId]);
    const idempotencyKey = this.pendingAttempts.get(identity) ?? crypto.randomUUID();
    this.pendingAttempts.set(identity,idempotencyKey);
    const owner = this.userId;
    const activeStep = browserFirstRelease ? this.paths.find((path) => path.id === pathId)?.units.find((unit) => unit.id === unitId)?.steps.find((step) => step.id === stepId) : undefined;
    const body={action:"complete-step",pathId,unitId,stepId,submission,contextCourseId,idempotencyKey,...metadata,expectedRevision,expectedUserId:owner??null};
    const result = browserFirstRelease
      ? { correct: Boolean(activeStep && isMicroReviewSubmissionCorrect(activeStep.interaction, submission)), completed: false, pathProgress: undefined, actionStepIds: undefined }
      : coursePreviewEnabled && owner && !metadata?.actionRunId ? await sendVersionedMicro(body).catch(error=>{
        // Once persisted, only the queue owns retries. A later manual answer
        // after a resolved rejection is a new attempt even if the text matches.
        if(error instanceof MicroPendingError && this.pendingAttempts.get(identity)===idempotencyKey)
          this.pendingAttempts.delete(identity);
        throw error;
      })
      : await apiRequest<{ correct: boolean; completed: boolean; pathProgress?: MicroPathProgress; actionStepIds?: string[] }>("/api/micro", { method: "POST", body: JSON.stringify(body) });
    if(session!==this.sessionGeneration) return {correct:false,completed:false};
    // An answered retry is new work; a network failure retains this exact identity.
    this.pendingAttempts.delete(identity);
    if (!owner || browserFirstRelease) {
      if (this.userId !== owner) return { correct: false, completed: false };
      if (!result.correct) return { correct: false, completed: false };
      const path = this.paths.find((item) => item.id === pathId); const unit = path?.units.find((item) => item.id === unitId);
      if (!path || !unit) return { correct: true, completed: false };
      const completedSteps = new Set(this.unitProgress.get(unitId)?.completedStepIds ?? []); completedSteps.add(stepId);
      const unitCompleted = unit.steps.every((step) => completedSteps.has(step.id));
      const nextStep = unit.steps.find((step) => !completedSteps.has(step.id));
      const now = new Date().toISOString(); const previous = this.pathProgress.get(pathId);
      this.unitProgress.set(unitId, { unitId, pathId, status: unitCompleted ? "completed" : "in_progress", currentStepId: nextStep?.id, completedStepIds: [...completedSteps], startedAt: previous?.startedAt ?? now, completedAt: unitCompleted ? now : undefined, updatedAt: now });
      const completedUnitIds = new Set([...this.unitProgress.values()].filter((item) => item.pathId === pathId && item.status === "completed").map((item) => item.unitId));
      const requiredUnits = path.units.filter((item) => item.required); const pathCompleted = requiredUnits.length > 0 && requiredUnits.every((item) => completedUnitIds.has(item.id));
      const nextUnit = path.units.find((item) => !completedUnitIds.has(item.id));
      this.pathProgress.set(pathId, { pathId, status: pathCompleted ? "completed" : "in_progress", currentUnitId: pathCompleted ? undefined : (unitCompleted ? nextUnit?.id : unitId), currentStepId: pathCompleted ? undefined : (unitCompleted ? nextUnit?.steps[0]?.id : nextStep?.id), startedAt: previous?.startedAt ?? now, completedAt: pathCompleted ? now : undefined, updatedAt: now });
      await this.saveBrowserProgress(owner, pathId);
      if (session !== this.sessionGeneration) return { correct: false, completed: false };
      this.emit();
      return { correct: true, completed: pathCompleted };
    }
    if (result.pathProgress) this.pathProgress.set(pathId, result.pathProgress);
    await this.hydrate(owner);
    if(session!==this.sessionGeneration) return {correct:false,completed:false};
    return { correct: result.correct, completed: result.completed, actionStepIds: result.actionStepIds };
  }

  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private emit() { this.listeners.forEach((listener) => listener()); }
}
