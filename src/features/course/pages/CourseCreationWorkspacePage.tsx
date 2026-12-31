import { useNewCourseText } from "./useNewCourseText";
import { atlasEnabled, coursePreviewEnabled } from "@/shared/atlasVisibility";
import { CourseReadinessPanel } from "../authoring/CourseReadinessPanel";
import { ArrowLeft, Bot, Check, ChevronRight, FileText, GitCompare, Network, Rocket, Sparkles, Upload, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { applicationServices, captureLearnerSession } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import { getAssistantTimelineMessage, proposeCourseCreatorAdjustment } from "@/features/assistant/assistantClient";
import type { CourseCreationScenario, CourseCreationScenarioResolver } from "@/features/course/creation/demoScenario";
import { applyCourseCreatorProposal, courseCreatorMetadata, courseCreatorStages, createCoursePreviewRuntime, createInitialCourseDesign, includedCourseKnowledgeIds, invalidateConfirmedThrough, restoreCourseCreatorDesign, validateCourseCreatorDesign, type CourseCreatorDesign, type CourseCreatorInput, type CourseCreatorOperation, type CourseCreatorProposal, type CourseCreatorStage } from "@/features/course/creation/courseCreator";
import { teacherDraft } from "../creation/teacherDraft";
import {AuthoringAccess,useAuthoringAccess} from "../authoring/AuthoringAccess";
import { restoreDraft } from "../authoring/restoreDraft";
import { saveCourseDraft } from "../authoring/draftWriter";
import { emptyCourseAuthoringDraft, type CourseAuthoringDraftState } from "@/features/course/authoring/courseAuthoringDraft";
import { buildCourseGraphData, type CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import { CourseGraph } from "@/features/course/graph/CourseGraph";
import { auditCourseAssetCoverage } from "@/features/course/runtime/courseAssetCoverage";
import { userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { apiRequest } from "@/shared/api/apiClient";
import { browserAI } from "@/shared/browser/release";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { readBrowserCourseBrief } from "@/features/assistant/browserAssistant";
import { browserStructuredGeneration } from "@/features/assistant/browserStructuredGeneration";
import { courseCreatorProposal, generateCourseCreatorProposalWith } from "../creation/courseCreatorProposal";

const stageLabels = ["学习需求", "要学什么", "课程结构", "内容准备", "课程草稿", "最后检查"];
const stageOutputLabels = ["需求卡", "学习范围", "课程结构预览", "学习内容计划", "已保存的草稿", "最终课程预览"];

function proposalFor(stage: CourseCreatorStage, title: string, operations: CourseCreatorOperation[]): CourseCreatorProposal {
  return { id: crypto.randomUUID(), stage, title, summary: "请核对以下改动，确认后会更新课程蓝图。", operations };
}
function operationLabel(operation: CourseCreatorOperation, titleById: Map<string, string>) {
  if (operation.type === "setRequirement") return `修改${{goal:"课程目标",learnerFoundation:"学习者基础",timeConstraint:"时间约束"}[operation.field]}：${operation.value}`;
  if (operation.type === "setPreferences") return `学习偏好：${operation.values.join("、") || "未指定"}`;
  if (operation.type === "includeKnowledge") {
    const role = operation.role === "target" ? "目标" : "可选";
    return `加入 ${titleById.get(operation.nodeId) ?? operation.nodeId}（${role}）`;
  }
  if (operation.type === "excludeKnowledge") return `移除 ${titleById.get(operation.nodeId) ?? operation.nodeId}`;
  if (operation.type === "setDesiredAsset") return `${operation.desired ? "希望安排" : "取消计划"} ${titleById.get(operation.nodeId) ?? operation.nodeId} · ${{ material: "学习资料", micro: "小练习", assignment: "实践任务" }[operation.assetType]}`;
  if (operation.type === "moveKnowledge") return `移动 ${titleById.get(operation.nodeId) ?? operation.nodeId} 到其他章节`;
  return `调整教学顺序：${operation.orderedKnowledgeIds.map((id) => titleById.get(id) ?? id).join(" → ")}`;
}
const graphCallbacks = { onChapterClick: () => {}, onChapterDoubleClick: () => {}, onKnowledgeClick: () => {}, onAssignmentClick: () => {} };
function creatorPublishValidation(runtime:CourseRuntimeData) { const knowledgeCount=new Set(runtime.curriculumCoverages.map((item)=>item.nodeId)).size; const materialCovered=new Set(runtime.materialKnowledgeCoverages.map((item)=>item.nodeId)).size; const assignmentCovered=new Set(runtime.assignmentCoverages.map((item)=>item.nodeId)).size; return {valid:Boolean(runtime.chapters.length&&runtime.lessons.length&&knowledgeCount),knowledgeCount,materialCovered,assignmentCovered,warnings:{missingMaterial:knowledgeCount-materialCovered,missingAssignment:knowledgeCount-assignmentCovered,microCoverageAvailable:false}}; }

type CreationProps={ session: MockSession; onLogout(): void; resolver?: CourseCreationScenarioResolver; entryMode?:"learner"|"teacher" };
export function CourseCreationWorkspacePage(props:CreationProps){
  const params = new URLSearchParams(useLocation().search);
  const courseId = params.get("courseId");
  const workspace=<CreationWorkspace key={JSON.stringify([props.session.userId, params.get("localBriefId")])} {...props}/>;
  return courseId && props.entryMode==="teacher"
    ? <AuthoringAccess actor={props.session.userId} courseId={courseId}>{workspace}</AuthoringAccess> : workspace;
}
function CreationWorkspace({session,onLogout,resolver,entryMode="learner"}:CreationProps){
  const authority=useAuthoringAccess();
  const authoringStore=useMemo(()=>authority.draftStore(applicationServices.courseAuthoringDraftRepository),[authority]);
  const navigate = useNavigate();
  const location = useLocation();
  const routeParams = new URLSearchParams(location.search); const briefMessageId = routeParams.get("briefId"); const teacherCourseId=routeParams.get("courseId"); const isTeacher=entryMode==="teacher";
  const creation=useNewCourseText(session.userId);
  const newTeacher=isTeacher&&!teacherCourseId;
  const initialGoal=newTeacher?creation.text.goal:"";
  const localBriefId = browserAI && !isTeacher ? routeParams.get("localBriefId") : null;
  const initialFiles = ((location.state as { files?: File[] } | null)?.files ?? []);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [goldenReference, setGoldenReference] = useState<CourseCreationScenario | null>(null);
  const [briefSession,setBriefSession]=useState("");
  const [brief, setBrief] = useState<CourseCreatorInput | null>(null);
  const [design, setDesign] = useState<CourseCreatorDesign | null>(null);
  const [stageIndex, setStageIndex] = useState(0);
  const [readinessDigest,setReadinessDigest]=useState("");
  const [confirmedThrough, setConfirmedThrough] = useState(-1);
  const [pendingProposal, setPendingProposal] = useState<CourseCreatorProposal | null>(null);
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantError, setAssistantError] = useState("");
  const [briefError, setBriefError] = useState("");
  const [draftCourseId, setDraftCourseId] = useState<string | null>(null);
  const [persistedRuntime, setPersistedRuntime] = useState<CourseRuntimeData | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState(false);
  const [teacherState,setTeacherState]=useState<CourseAuthoringDraftState>();
  const [draftRevision,setDraftRevision]=useState(0);
  type Checkpoint={stage:number;confirmed:number;design:Pick<CourseCreatorDesign,"requirements"|"scope"|"curriculum"> & {assets:Partial<CourseCreatorDesign["assets"]>}};
  const checkpointKey = localBriefId ? `course-creator:${localBriefId}` : null;
  const draftEpoch = useRef(0);
  useLayoutEffect(() => () => { draftEpoch.current++; }, [location.key, session.userId]);
  const [checkpoint,setCheckpoint]=useState<Checkpoint|null>(null);
  const [checkpointRevision,setCheckpointRevision]=useState(0);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const [publishValidation, setPublishValidation] = useState<{ valid: boolean; knowledgeCount: number; materialCovered: number; assignmentCovered: number; warnings: { missingMaterial: number; missingAssignment: number; microCoverageAvailable: boolean } } | null>(null);
  const [manualGoal, setManualGoal] = useState("");
  const [manualFoundation, setManualFoundation] = useState("");
  const [manualTime, setManualTime] = useState("");
  const [manualPreferences, setManualPreferences] = useState("");
  const [manualTargetId,setManualTargetId]=useState("");

  const access = useMemo(() => userKnowledgeAccess(session.userId), [session.userId]);
  const graph = useMemo(() => applicationServices.knowledgeRepository.getVisibleGraph(access), [access]);
  const titleById = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node.title])), [graph.nodes]);
  const sourceRuntime = brief?.sourceCourseId ? applicationServices.courseRepository.getCourse(brief.sourceCourseId) : null;

  useEffect(() => {
    let alive = true;
    if(isTeacher){if(!brief)setBrief({goal:"",targetKnowledge:[],availableKnowledgeIds:graph.nodes.filter((node)=>node.status==="active").map((node)=>node.id),profile:{courseType:"standard",authoringRole:"teacher",visibility:"platform-published",source:"teacher-manual"}});return()=>{alive=false;};}
    if (localBriefId) {
      void readBrowserCourseBrief(session.userId, localBriefId).then(saved => {
        if (!saved) throw new Error("当前浏览器找不到这份简报。请重新打开或生成简报。");
        if (alive) setBrief({ ...saved, profile: { courseType: "personal", authoringRole: "learner", visibility: "owner-private", source: "assistant-brief" } });
      }).catch(error => { if (alive) setBriefError(error instanceof Error ? error.message : "课程简报读取失败。"); });
      return () => { alive = false; };
    }
    if (!briefMessageId) { setBriefError("还没有课程创建简报。"); return; }
    void getAssistantTimelineMessage(briefMessageId).then((message) => {
      if (!alive) return;
      if (message.structuredContent?.type !== "course_creation_brief") throw new Error("该 Assistant timeline 项不是 Course Creation Brief");
      setBriefSession(message.sessionId);
      setBrief({...message.structuredContent,profile:{courseType:"personal",authoringRole:"learner",visibility:"owner-private",source:"assistant-brief"}});
    }).catch((error) => { if (alive) setBriefError(error instanceof Error ? error.message : "Course Creation Brief 加载失败"); });
    return () => { alive = false; };
  }, [briefMessageId,graph.nodes,isTeacher,localBriefId,session.userId]);
  useEffect(() => {
    if (!draftCourseId) { setPublishValidation(null); return; }
    if(isTeacher){setPublishValidation(persistedRuntime?creatorPublishValidation(persistedRuntime):null);return;}
    void apiRequest<{ validation: NonNullable<typeof publishValidation> }>(`/api/courses?publishCheckCourseId=${encodeURIComponent(draftCourseId)}`).then((result) => setPublishValidation(result.validation)).catch((error) => setAssistantError(error instanceof Error ? error.message : "课程结构检查失败"));
  }, [draftCourseId,isTeacher,persistedRuntime]);
  useEffect(() => {
    let alive = true;
    if(isTeacher){
      if(!teacherCourseId){setRecoveryChecked(true);return;}
      void Promise.all([apiRequest<{course:CourseRuntimeData}>(`/api/courses?id=${encodeURIComponent(teacherCourseId)}${coursePreviewEnabled?"&view=authoring":""}`),authoringStore.getDraft(teacherCourseId)]).then(([loaded,authoring])=>{
        if(!alive)return;
        const {base,state,revision}=restoreDraft(loaded.course,authoring,coursePreviewEnabled);
        const runtime=authoring.draft?.previewRuntime??base;
        setTeacherState(state);
        setDraftCourseId(teacherCourseId);setPersistedRuntime(runtime);setDraftRevision(revision);
        if(loaded.course.course.lifecycle==="published"){setPublished(true);setConfirmedThrough(5);setStageIndex(5);}else{setConfirmedThrough(3);setStageIndex(4);}setRecoveryChecked(true);
      }).catch((error)=>{if(alive){setBriefError(error instanceof Error?error.message:"教师课程草稿恢复失败");setRecoveryChecked(true);}});return()=>{alive=false;};
    }
    if (checkpointKey) {
      void readAccountData<Checkpoint>(session.userId, checkpointKey).then(saved => {
        if (!alive) return;
        if (saved) {
          setCheckpoint(saved);
          setStageIndex(saved.stage);
          setConfirmedThrough(saved.confirmed);
        }
        setRecoveryChecked(true);
      }).catch(() => { if (alive) setBriefError("本机课程设计进度暂时无法读取。"); });
      return () => { alive = false; };
    }
    if (!briefMessageId) return;
    void Promise.all([apiRequest<{ course: CourseRuntimeData | null; courseId: string | null; lifecycle: "draft" | "published" | null }>(`/api/courses?creationBriefMessageId=${encodeURIComponent(briefMessageId)}`),
      apiRequest<{revision:number;progress:Checkpoint|null}>(`/api/courses?creatorCheckpoint=${encodeURIComponent(briefMessageId)}`)]).then(([result, saved]) => {
      if (!alive) return;
      setCheckpointRevision(saved.revision);
      if (!result.course || !result.courseId || !result.lifecycle) {
        if(saved.progress){setCheckpoint(saved.progress);setStageIndex(saved.progress.stage);setConfirmedThrough(saved.progress.confirmed);}
        setRecoveryChecked(true);return;
      }
      setDraftCourseId(result.courseId); setPersistedRuntime(result.course);
      if (result.lifecycle === "published") { setPublished(true); setConfirmedThrough(5); setStageIndex(5); }
      else { setConfirmedThrough(3); setStageIndex(4); }
      setRecoveryChecked(true);
    }).catch((error) => {
      if (!alive) return;
      setBriefError(error instanceof Error ? error.message : "课程草稿恢复失败");
      setRecoveryChecked(true);
    });
    return () => { alive = false; };
  }, [briefMessageId,isTeacher,teacherCourseId,checkpointKey,session.userId,authoringStore]);
  useEffect(() => {
    let alive = true;
    if (!resolver) { setGoldenReference(null); return () => { alive = false; }; }
    void resolver.resolve(files).then((scenario) => { if (alive) setGoldenReference(scenario); });
    return () => { alive = false; };
  }, [files, resolver]);
  useEffect(() => {
    if (!brief || design || !recoveryChecked) return;
    const base = createInitialCourseDesign(brief, graph, sourceRuntime, files.map((file) => file.name));
    const initial = persistedRuntime ? restoreCourseCreatorDesign(base, persistedRuntime, graph) : checkpoint ? {...base,...checkpoint.design,assets:{...base.assets,...checkpoint.design.assets}} : base;
    setDesign(initial); setManualGoal(initialGoal||initial.requirements.goal); setManualFoundation(foundationText(initial.requirements.learnerFoundation)); setManualTime(initial.requirements.timeConstraint); setManualPreferences(initial.requirements.preferences.join("，"));setManualTargetId(initial.scope.targetKnowledgeIds[0]??"");
  }, [brief, design, files, graph, persistedRuntime, recoveryChecked, sourceRuntime, checkpoint,initialGoal]);
  useEffect(() => {
    const referenceMaterialNames = files.map((file) => file.name);
    setDesign((current) => current ? {
      ...current,
      requirements: { ...current.requirements, referenceMaterialNames },
      assets: { ...current.assets, referenceMaterialNames }
    } : current);
  }, [files]);

  const validation = useMemo(() => design ? validateCourseCreatorDesign(design, graph) : { fatal: [], warnings: [], valid: false }, [design, graph]);
  const proposedDesign = useMemo(() => design && pendingProposal ? applyCourseCreatorProposal(design, pendingProposal, graph) : null, [design, graph, pendingProposal]);
  const proposedValidation = useMemo(() => proposedDesign ? validateCourseCreatorDesign(proposedDesign, graph) : null, [proposedDesign, graph]);
  const previewRuntime = useMemo(() => design ? createCoursePreviewRuntime(design) : null, [design]);
  const graphData = useMemo(() => previewRuntime ? buildCourseGraphData(previewRuntime, undefined, graph) : null, [graph, previewRuntime]);
  const sourceIds = useMemo(() => new Set(sourceRuntime?.curriculumCoverages.map((coverage) => coverage.nodeId) ?? []), [sourceRuntime]);
  const includedIds = design ? includedCourseKnowledgeIds(design.scope) : [];
  const runtimeForAssetCheck = persistedRuntime ?? previewRuntime;
  const executableMicroKnowledgeIds = runtimeForAssetCheck ? includedIds.filter((nodeId) => Boolean(applicationServices.microLearningRepository.getLesson(nodeId, { courseId: runtimeForAssetCheck.course.id }) || (!isTeacher && sourceRuntime && applicationServices.microLearningRepository.getLesson(nodeId,{courseId:sourceRuntime.course.id})))) : [];
  const sourceDiff = design ? { keep: includedIds.filter((id) => sourceIds.has(id)), remove: [...sourceIds].filter((id) => !includedIds.includes(id)), add: includedIds.filter((id) => !sourceIds.has(id)) } : { keep: [], remove: [], add: [] };
  const assetAudit = persistedRuntime
    ? auditCourseAssetCoverage(persistedRuntime, { microKnowledgeIds: executableMicroKnowledgeIds, practiceEmphasis: Boolean(design?.assets.desiredAssignmentKnowledgeIds.length) })
    : previewRuntime
      ? auditCourseAssetCoverage(previewRuntime, { microKnowledgeIds: executableMicroKnowledgeIds, practiceEmphasis: Boolean(design?.assets.desiredAssignmentKnowledgeIds.length) })
      : null;

  function openAssistantForBrief() {
    const trigger = document.querySelector<HTMLButtonElement>(".course-design-assistant-trigger");
    if (trigger?.getAttribute("aria-expanded") !== "true") trigger?.click();
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>(".eduflow-assistant-panel textarea")?.focus(), 80);
  }

  function queueManualRequirements() {
    setPendingProposal(proposalFor("requirements", "需求手动调整", [
      { type: "setRequirement", field: "goal", value: manualGoal.trim() }, { type: "setRequirement", field: "learnerFoundation", value: manualFoundation.trim() },
      { type: "setRequirement", field: "timeConstraint", value: manualTime.trim() }, { type: "setPreferences", values: manualPreferences.split(/[，,；;\n]/).map((item) => item.trim()).filter(Boolean) },
      ...(manualTargetId&&!design?.scope.targetKnowledgeIds.includes(manualTargetId)?[{type:"includeKnowledge" as const,nodeId:manualTargetId,role:"target" as const}]:[])
    ]));
  }
  async function applyPending() {
    if (!pendingProposal || !proposedDesign || !proposedValidation?.valid) return;
    if(publishing || !await saveCheckpoint(proposedDesign,stageIndex,invalidateConfirmedThrough(confirmedThrough,stageIndex)))return;
    if(pendingProposal.stage==="requirements"){
      setManualGoal(proposedDesign.requirements.goal);
      setManualFoundation(foundationText(proposedDesign.requirements.learnerFoundation));
      setManualTime(proposedDesign.requirements.timeConstraint);
      setManualPreferences(proposedDesign.requirements.preferences.join("，"));
      if(newTeacher)creation.change({goal:proposedDesign.requirements.goal});
    }
    setAssistantError("");
    setDesign(proposedDesign); setPendingProposal(null); setConfirmedThrough((value) => invalidateConfirmedThrough(value, stageIndex));
  }
  async function askAssistant() {
    if (!design || (!briefMessageId && !localBriefId) || isTeacher || !assistantInput.trim()) return;
    setAssistantBusy(true); setAssistantError("");
    try {
      const stage = courseCreatorStages[stageIndex];
      if (browserAI) {
        const visibleKnowledge = graph.nodes.filter(node => node.status === "active" && node.scope === "global")
          .map(({ id, title, description }) => ({ id, title, description: description.slice(0, 75) }));
        const generated = await generateCourseCreatorProposalWith({
          stage, instruction: assistantInput.trim(), brief, current: design, visibleKnowledge,
          chapterIds: design.curriculum.chapters.map(chapter => chapter.id),
        }, browserStructuredGeneration(session.userId));
        setPendingProposal(courseCreatorProposal(stage, generated));
      } else if (briefMessageId) {
        const result = await proposeCourseCreatorAdjustment({ briefMessageId, stage, instruction: assistantInput.trim(), current: design, context: { workspace: "courses", experienceMode: "design", courseId: draftCourseId ?? undefined, selectedObject: `course-creator:${stage}` } });
        setPendingProposal(result.proposal);
      }
      setAssistantInput("");
    } catch (error) { setAssistantError(error instanceof Error ? error.message : "助手提议生成失败"); }
    finally { setAssistantBusy(false); }
  }
  async function saveCheckpoint(next:CourseCreatorDesign,stage:number,confirmed:number) {
    if(isTeacher || (!briefMessageId && !checkpointKey) || draftCourseId)return true;
    setPublishing(true);setAssistantError("");
    try {
      if (checkpointKey) {
        await updateAccountData<Checkpoint>(session.userId, checkpointKey, () => ({ design: next, stage, confirmed }));
        return true;
      }
      const result=await apiRequest<{revision:number}>(`/api/courses?creatorCheckpoint=${encodeURIComponent(briefMessageId!)}`,{
        method:"PUT",body:JSON.stringify({revision:checkpointRevision,progress:{design:next,stage,confirmed}})});
      setCheckpointRevision(result.revision);return true;
    }catch(error){setAssistantError(error instanceof Error?error.message:"保存失败");return false;}
    finally{setPublishing(false);}
  }
  async function confirmAndContinue() {
    if (!validation.valid || !design || publishing) return;
    if(!await saveCheckpoint(design,Math.min(5,stageIndex+1),Math.max(confirmedThrough,stageIndex)))return;
    setConfirmedThrough((value) => Math.max(value, stageIndex)); setStageIndex((value) => Math.min(5, value + 1)); setPendingProposal(null);
  }
  async function createDraft() {
    if (!design || (!isTeacher&&!briefMessageId&&!localBriefId) || !validation.valid || publishing) return;
    const epoch = draftEpoch.current;
    const owner = captureLearnerSession(session.userId);
    const live = () => !localBriefId || (owner() && epoch === draftEpoch.current);
    if (!live()) return;
    setPublishing(true); setAssistantError("");
    try {
      if(isTeacher){
        const courseId=draftCourseId??(await apiRequest<{courseId:string}>("/api/courses",{method:"POST",body:JSON.stringify({title:design.requirements.goal,description:design.requirements.goal,targetOutcome:design.requirements.goal})})).courseId;
        if(!draftCourseId){setDraftCourseId(courseId);creation.clear();}
        const outline=createCoursePreviewRuntime(design,courseId);
        const {runtime,state}=coursePreviewEnabled
          ? teacherDraft(outline,graph,persistedRuntime && teacherState ? {runtime:persistedRuntime,state:teacherState} : undefined)
          : {runtime:outline,state:emptyCourseAuthoringDraft(courseId)};
        const saved=await authority.save(()=>saveCourseDraft(applicationServices.courseAuthoringDraftRepository,runtime,state,draftRevision));
        setTeacherState(state);
        setDraftCourseId(courseId);setPersistedRuntime(runtime);setDraftRevision(saved.revision);setPublishValidation(creatorPublishValidation(runtime));setConfirmedThrough(3);setStageIndex(4);
        if(!draftCourseId)navigate(`/teaching/create?courseId=${encodeURIComponent(courseId)}`,{replace:true});return;
      }
      const { goal, learnerFoundation, timeConstraint, preferences, referenceCourseId } = design.requirements;
      const { targetKnowledgeIds, prerequisiteKnowledgeIds, optionalKnowledgeIds } = design.scope;
      const metadata = courseCreatorMetadata(design);
      const { desiredMaterialKnowledgeIds, desiredMicroKnowledgeIds, desiredAssignmentKnowledgeIds } = metadata;
      if (localBriefId && checkpointKey) {
        await updateAccountData<Checkpoint>(session.userId, checkpointKey,
          () => ({ design, stage: stageIndex, confirmed: confirmedThrough }));
        if (!live()) return;
      }
      const payload = localBriefId ? {
        browserBriefId: localBriefId, expectedUserId: session.userId,
        requirements: { goal, learnerFoundation, timeConstraint, preferences, referenceCourseId },
        scope: { targetKnowledgeIds, prerequisiteKnowledgeIds, optionalKnowledgeIds },
        curriculum: { chapters: design.curriculum.chapters.map(({ title, knowledgeIds }) => ({ title, knowledgeIds })) },
        creatorMetadata: { desiredMaterialKnowledgeIds, desiredMicroKnowledgeIds, desiredAssignmentKnowledgeIds },
      } : {
        creationBriefMessageId: briefMessageId, requirements: design.requirements, scope: design.scope,
        curriculum: design.curriculum, creatorMetadata: metadata,
      };
      const result = await apiRequest<{ courseId: string; lifecycle: "draft" | "published"; briefMessageId?: string }>("/api/courses", {
        method: "POST", body: JSON.stringify(payload),
      });
      if (!live()) return;
      if (localBriefId && result.briefMessageId) {
        window.location.replace(`/courses/create?briefId=${encodeURIComponent(result.briefMessageId)}`);
        return;
      }
      const [loaded, check] = await Promise.all([
        apiRequest<{ course: CourseRuntimeData }>(`/api/courses?id=${encodeURIComponent(result.courseId)}`),
        apiRequest<{ validation: NonNullable<typeof publishValidation> }>(`/api/courses?publishCheckCourseId=${encodeURIComponent(result.courseId)}`)
      ]);
      setDraftCourseId(result.courseId); setPersistedRuntime(loaded.course);
      setPublishValidation(check.validation);
      if (result.lifecycle === "published") { setPublished(true); setConfirmedThrough(5); setStageIndex(5); }
      else { setConfirmedThrough(3); setStageIndex(4); }
    } catch (error) {
      if (live()) setAssistantError(error instanceof Error ? error.message : "课程草稿创建失败。");
    } finally { if (live()) setPublishing(false); }
  }
  async function publishCourse() {
    if (!draftCourseId || published) return;
    setPublishing(true); setAssistantError("");
    try {
      if(isTeacher)await authority.run(()=>applicationServices.courseAuthoringDraftRepository.publish(draftCourseId,draftRevision,readinessDigest),"publish");
      else await apiRequest("/api/courses", { method: "PATCH", body: JSON.stringify({ courseId: draftCourseId, lifecycle: "published", readinessDigest }) });
      const loaded = await apiRequest<{ course: CourseRuntimeData }>(`/api/courses?id=${encodeURIComponent(draftCourseId)}`);
      setPersistedRuntime(loaded.course); setPublished(true); setConfirmedThrough(5);
    } catch (error) { setAssistantError(error instanceof Error ? error.message : "Course Publish 失败"); }
    finally { setPublishing(false); }
  }

  if (briefError) return <main className="atlas-page-shell creator-page"><section className="creator-error ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24" aria-labelledby="creator-error-title"><div className="creator-error-head"><span className="creator-error-icon" aria-hidden="true"><Sparkles size={20} /></span><div className="creator-error-copy"><span className="creator-error-kicker">课程创建</span><h1 id="creator-error-title">无法开始课程创建</h1><p>{briefError}</p><p className="creator-error-next">EduFlow Assistant 会先根据你的目标整理课程创建简报，然后才能进入六步创建。下一步：打开 EduFlow Assistant 整理简报。</p></div></div><div className="creator-error-actions">{isTeacher ? <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" onClick={() => navigate("/teaching")}>返回教学管理</button> : <>
    <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" onClick={openAssistantForBrief}>打开 EduFlow Assistant 整理简报</button>
    {atlasEnabled && <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => navigate("/archive")}>打开我的档案</button>}
    <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => navigate("/")}>返回首页</button>
  </>}</div></section></main>;
  if (!design || !brief) return <main className="atlas-page-shell creator-page"><section className="creator-error ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24"><Sparkles/><h1>正在读取课程创建上下文…</h1></section></main>;

  const stage = courseCreatorStages[stageIndex];
  const displayRuntime = persistedRuntime ?? previewRuntime!;
  const displayGraphData = persistedRuntime ? buildCourseGraphData(persistedRuntime, undefined, graph) : graphData!;
  const previewHref=draftCourseId?(isTeacher?`/courses/${draftCourseId}?experience=design&creator=teacher`:`/courses/${draftCourseId}`):"";
  const completedHref=draftCourseId?(isTeacher?`/courses/${draftCourseId}?experience=design`:`/courses/${draftCourseId}`):"";

  const waiting = pendingProposal && pendingProposal.operations.length>0;
  const pendingStatus = waiting ? (proposedValidation?.valid ? "提议检查通过，请确认并应用" : proposedValidation?.fatal[0]) : null;
  const missingGoal = !manualGoal.trim();
  const missingTarget = !manualTargetId && !design.scope.targetKnowledgeIds.length;
  const draftChanged=stage==="requirements" && (manualGoal.trim()!==design.requirements.goal.trim()
    || manualTime.trim()!==design.requirements.timeConstraint.trim()
    || manualFoundation.trim()!==foundationText(design.requirements.learnerFoundation).trim()
    || manualPreferences!==design.requirements.preferences.join("，")
    || Boolean(manualTargetId && !design.scope.targetKnowledgeIds.includes(manualTargetId)));
  const checkMessage=stage==="requirements" && !waiting && (missingGoal||missingTarget)
    ? (missingGoal?"请填写课程目标":"请选择核心学习内容")
    : pendingStatus??(draftChanged?"已修改需求，请生成修改提议":validation.fatal[0] ?? validation.warnings[0] ?? "当前阶段检查通过");
  return <main className="atlas-page-shell creator-page"><div className="creator-shell">
    <header className="creator-heading"><div><span className="atlas-kicker">六步课程创建 · {isTeacher?"标准课程":"个人课程"}</span><h1>{newTeacher && creation.text.title || design.requirements.goal||"创建一门标准课程"}</h1>
      {newTeacher&&!draftCourseId&&<button className="atlas-secondary" disabled={publishing} onClick={()=>navigate("/teaching/create/blank")}>带上课名和目标，切换为空白建课</button>}<p>参考课程和资料只帮助你做决定，不会改变六步流程；没有资料也可以完成创建。</p></div>{draftCourseId ? <span className={`creator-lifecycle ${published ? "published" : "draft"}`}>{published ? "已发布" : "课程草稿"}</span> : null}</header>
    <nav className="creator-stepper" aria-label="课程创建步骤">{stageLabels.map((label, index) => <button key={label} className={`${index === stageIndex ? "active" : ""} ${index <= confirmedThrough ? "done" : ""}`} disabled={index > Math.max(stageIndex, confirmedThrough + 1)} onClick={() => { setStageIndex(index); setPendingProposal(null); }}><i>{index <= confirmedThrough ? <Check size={13}/> : index + 1}</i><span>{label}<small>{stageOutputLabels[index]}</small></span>{index < 5 ? <ChevronRight size={14}/> : null}</button>)}</nav>
    <div className="creator-workspace"><section className="creator-result glass-v2">
      {stage === "requirements" ? <RequirementsResult design={design} sourceTitle={sourceRuntime?.course.title} files={files} goldenReference={goldenReference} knowledgeOptions={graph.nodes.filter((node)=>node.status==="active")} manual={{ goal: manualGoal, foundation: manualFoundation, time: manualTime, preferences: manualPreferences,targetId:manualTargetId }} invalidate={()=>setPendingProposal(null)} setManual={{ goal: (goal:string)=>{setManualGoal(goal);if(newTeacher&&!draftCourseId)creation.change({goal})}, foundation: setManualFoundation, time: setManualTime, preferences: setManualPreferences,targetId:setManualTargetId }} queue={queueManualRequirements} setFiles={setFiles}/> : null}
      {stage === "scope" ? <ScopeResult design={design} sourceRuntime={sourceRuntime} sourceDiff={sourceDiff} sourceCount={sourceIds.size} titleById={titleById} setProposal={setPendingProposal}/> : null}
      {stage === "structure" ? <StructureResult design={design} graphData={graphData!} titleById={titleById} setProposal={setPendingProposal}/> : null}
      {stage === "assets" ? <AssetsResult design={design} includedIds={includedIds} executableMicroKnowledgeIds={executableMicroKnowledgeIds} titleById={titleById} files={files} sourceRuntime={sourceRuntime} setProposal={setPendingProposal}/> : null}
      {stage === "draft" ? <DraftResult design={design} includedCount={includedIds.length} validation={validation} graphData={draftCourseId ? displayGraphData : graphData!} runtime={persistedRuntime} assetAudit={assetAudit}/> : null}
      {stage === "publish" && draftCourseId && !published && <CourseReadinessPanel courseId={draftCourseId} draft={isTeacher} privateCourse={!isTeacher} onReview={setReadinessDigest}/>}
      {localBriefId && stage === "draft" ? <p className="creator-warning">创建课程草稿会把你确认的课程设计保存到账号。</p> : null}
      {stage === "publish" ? <PublishResult runtime={displayRuntime} graphData={displayGraphData} assetAudit={assetAudit} validation={publishValidation}/> : null}
      {pendingProposal && proposedValidation ? <ProposalPreview proposal={pendingProposal} validation={proposedValidation} titleById={titleById} cancel={() => setPendingProposal(null)} apply={applyPending}/> : null}
    </section>
    <aside className="creator-assistant glass-v2"><header><Bot/><span><strong>EduFlow Assistant</strong><small>同一个全局助手 · {stageLabels[stageIndex]}阶段</small></span></header><div className="creator-assistant-context"><span>当前产物</span><strong>{stageOutputLabels[stageIndex]}</strong><small>助手先生成提议和预览，校验通过并经你确认后才会应用。</small></div><p>{isTeacher?"填写课程要求后生成修改提议。确认并应用后，才能继续下一步。":["澄清目标、基础、限制与偏好。", "缩放学习点范围；只引用真实可见的学习点。", "调整章节与教学顺序；不修改学习点的前置事实。", "解释资源缺口；缺失资源不阻止创建。", "检查草稿与校验结果。", "解释发布提醒；不能自行发布。"][stageIndex]}</p><textarea disabled={isTeacher} value={assistantInput} onChange={(event) => setAssistantInput(event.target.value)} placeholder={isTeacher?"请使用课程蓝图中的手动修改需求。":stageIndex === 1 ? "例如：内容太多，只保留做出第一个模型必须学的" : stageIndex === 2 ? "例如：不要先讲太多理论，早点让我完成第一次实践" : "告诉助手你想怎样微调当前阶段"}/><button className="atlas-primary" disabled={isTeacher||assistantBusy || !assistantInput.trim()} onClick={() => void askAssistant()}>{assistantBusy ? "正在生成修改提议…" : "生成修改提议"}</button>{assistantError ? <p role="alert" className="creator-assistant-error">{assistantError}</p> : null}<small>所有改动需由你确认，发布前请再核对。</small></aside></div>
    <footer className="creator-footer">{!isTeacher && !draftCourseId && (briefMessageId || localBriefId) && design && <button type="button" className="atlas-secondary" disabled={publishing || Boolean(pendingProposal)} onClick={async () => {
      if (!await saveCheckpoint(design, stageIndex, confirmedThrough)) return;
      if (localBriefId) navigate("/?" + new URLSearchParams({ object: "brief", objectMessageId: localBriefId }));
      else if (briefMessageId) navigate("/?" + new URLSearchParams({ object: "brief", objectMessageId: briefMessageId, session: briefSession }));
    }}>{localBriefId ? "保存到浏览器并返回简报" : "保存并回对话"}</button>}<button className="atlas-secondary" disabled={stageIndex === 0 || published} onClick={() => { setStageIndex((value) => Math.max(0, value - 1)); setPendingProposal(null); }}><ArrowLeft size={15}/>返回修改</button><span role="status">{checkMessage}</span>
      {stage==="requirements" && (waiting || missingGoal || missingTarget) && <button className="atlas-secondary" onClick={()=>{
        const field=document.querySelector<HTMLElement>(waiting && proposedValidation?.valid ? ".creator-proposal .atlas-primary" : missingGoal?".creator-manual textarea":".creator-manual select");
        const container=field?.closest("details");
        if(container)container.open=true;
        field?.focus();
      }}>{waiting&&proposedValidation?.valid?"查看待应用提议":"查看缺项"}</button>}{stageIndex < 4 ? <button className="atlas-primary" disabled={publishing || !validation.valid || Boolean(pendingProposal) || draftChanged} onClick={confirmAndContinue}>确认{stageLabels[stageIndex]}并继续<ChevronRight size={15}/></button> : stageIndex === 4 ? draftCourseId ? <><button className="atlas-secondary" onClick={() => window.location.assign(previewHref)}>打开课程草稿</button><button className="atlas-secondary" disabled={publishing || !validation.valid} onClick={() => void createDraft()}>{publishing ? "正在保存…" : "保存当前修改"}</button><button className="atlas-primary" onClick={() => { setConfirmedThrough(4); setStageIndex(5); }}>确认草稿，进入最后检查<ChevronRight size={15}/></button></> : <button className="atlas-primary" disabled={publishing || !validation.valid} onClick={() => void createDraft()}>{publishing ? "正在创建课程草稿…" : "创建课程草稿"}</button> : published ? <button className="atlas-primary" onClick={() => window.location.assign(completedHref)}>{isTeacher?"进入高级设计模式":"打开我的课程"}</button> : <><button className="atlas-secondary" onClick={() => window.location.assign(previewHref)}>打开草稿预览</button><button className="atlas-primary" disabled={publishing || !draftCourseId || !publishValidation?.valid || !readinessDigest} onClick={() => void publishCourse()}>{publishing ? "正在完成…" : isTeacher?"发布标准课程":"完成创建"}</button></>}</footer>
  </div></main>;
}

function ResultTitle({ icon, step, title }: { icon: React.ReactNode; step: string; title: string }) { return <div className="creator-section-title">{icon}<span><small>{step}</small><h2>{title}</h2></span></div>; }
function foundationText(text:string){
  return text==="按当前 Learner Context，创建前再次确认"?"按当前学习基础，创建前再次确认":text;
}
function RequirementsResult({invalidate, design, sourceTitle, files, goldenReference, knowledgeOptions, manual, setManual, queue, setFiles }: any) {
  return <><ResultTitle icon={<FileText/>} step="第 1 步结果" title="课程蓝图"/><div className="creator-blueprint"><span className="atlas-kicker">课程目标</span><h3>{design.requirements.goal||"请填写课程目标并选择核心学习内容"}</h3><dl><div><dt>学习者基础</dt><dd>{foundationText(design.requirements.learnerFoundation)}</dd></div><div><dt>时间约束</dt><dd>{design.requirements.timeConstraint}</dd></div><div><dt>学习偏好</dt><dd>{design.requirements.preferences.join(" · ") || "未指定"}</dd></div>{design.requirements.requestedAdjustments ? <div><dt>补充要求（原文）</dt><dd>{design.requirements.requestedAdjustments}</dd></div> : null}<div><dt>参考课程</dt><dd>{sourceTitle ?? "无"}</dd></div><div><dt>参考资料</dt><dd>{files.map((file: File) => file.name).join("、") || "无（可完整创建）"}</dd></div></dl>{goldenReference ? <p className="creator-reference-note"><Sparkles size={14}/>已识别示例参考「{goldenReference.sourceLabel}」；它只辅助生成提议，不会绕过六步确认。</p> : null}</div><details onChangeCapture={invalidate} className="creator-manual" open={design.profile.authoringRole==="teacher"}><summary>手动修改需求</summary><label>课程目标<textarea value={manual.goal} onChange={(event) => setManual.goal(event.target.value)}/></label>{design.profile.authoringRole==="teacher"?<label>核心学习内容<select required value={manual.targetId} onChange={(event)=>setManual.targetId(event.target.value)}><option value="">请选择一个正式学习点</option>{knowledgeOptions.map((node:any)=><option key={node.id} value={node.id}>{node.title}</option>)}</select></label>:null}<label>学习者基础<input value={manual.foundation} onChange={(event) => setManual.foundation(event.target.value)}/></label><label>时间约束<input value={manual.time} onChange={(event) => setManual.time(event.target.value)}/></label><label>学习偏好<input value={manual.preferences} onChange={(event) => setManual.preferences(event.target.value)}/></label><label className="atlas-secondary creator-upload"><Upload size={14}/>添加可选 PDF<input hidden type="file" accept=".pdf" onChange={(event) => { const file = event.target.files?.[0]; if (file) setFiles([file]); }}/></label><button className="atlas-secondary" onClick={queue}>生成修改提议</button></details></>;
}
function ScopeResult({ design, sourceRuntime, sourceDiff, sourceCount, titleById, setProposal }: any) {
  return <><ResultTitle icon={<Network/>} step="第 2 步结果" title="这门课要学什么"/>{sourceRuntime ? <div className="creator-scope-diff"><span>参考课程<strong>{sourceCount} 项学习内容</strong></span><span className="keep">保留<strong>{sourceDiff.keep.length}</strong></span><span className="remove">暂不学习<strong>{sourceDiff.remove.length}</strong></span><span className="add">新增<strong>{sourceDiff.add.length}</strong></span></div> : null}<div className="creator-scope-map">{(["targetKnowledgeIds", "prerequisiteKnowledgeIds", "optionalKnowledgeIds", "excludedKnowledgeIds"] as const).map((key) => <ScopeBucket key={key} bucketKey={key} ids={design.scope[key]} titleById={titleById} setProposal={setProposal}/>)}</div></>;
}
function ScopeBucket({ bucketKey, ids, titleById, setProposal }: { bucketKey: "targetKnowledgeIds" | "prerequisiteKnowledgeIds" | "optionalKnowledgeIds" | "excludedKnowledgeIds"; ids: string[]; titleById: Map<string, string>; setProposal(value: CourseCreatorProposal): void }) {
  const [expanded, setExpanded] = useState(false); const visible = expanded ? ids : ids.slice(0, 8); const derived = bucketKey === "prerequisiteKnowledgeIds";
  const labels = { targetKnowledgeIds: "核心目标", prerequisiteKnowledgeIds: "必要基础", optionalKnowledgeIds: "可选扩展", excludedKnowledgeIds: "暂不学习" };
  return <section className={bucketKey}><h3>{labels[bucketKey]}<small>{ids.length}</small></h3>{derived ? <p>由事实前置关系自动整理，不能手工指定。</p> : null}{visible.map((id) => derived ? <span className="creator-scope-item readonly" key={id}><strong>{titleById.get(id) ?? id}</strong></span> : <button className="creator-scope-item" key={id} onClick={() => bucketKey === "excludedKnowledgeIds" ? setProposal(proposalFor("scope", "加入学习内容", [{ type: "includeKnowledge", nodeId: id, role: "optional" }])) : setProposal(proposalFor("scope", "移除学习内容", [{ type: "excludeKnowledge", nodeId: id }]))}><strong>{titleById.get(id) ?? id}</strong>{bucketKey === "excludedKnowledgeIds" ? "+" : "×"}</button>)}{ids.length > 8 ? <button className="atlas-secondary" onClick={() => setExpanded((value) => !value)}>{expanded ? "收起" : `展开全部（${ids.length}）`}</button> : null}{!ids.length ? <p>无</p> : null}</section>;
}
function StructureResult({ design, graphData, titleById, setProposal }: any) {
  return <><ResultTitle icon={<GitCompare/>} step="第 3 步结果 · 从左到右" title="横向课程树草稿"/><div className="creator-graph"><CourseGraph graphData={graphData} view="full" focusedChapterId={null} mode="knowledge" selectedId={null} searchMatchId={null} {...graphCallbacks}/></div><div className="creator-chapter-summary">{design.curriculum.chapters.map((chapter: any, index: number) => <article key={chapter.id}><small>第 {index + 1} 章</small><strong>{chapter.title}</strong><span>{chapter.knowledgeIds.length} 个学习点</span>{chapter.knowledgeIds.map((id: string) => <label key={id}>{titleById.get(id) ?? id}<select value={chapter.id} onChange={(event) => setProposal(proposalFor("structure", "移动学习点", [{ type: "moveKnowledge", nodeId: id, chapterId: event.target.value }]))}>{design.curriculum.chapters.map((candidate: any) => <option key={candidate.id} value={candidate.id}>{candidate.title}</option>)}</select></label>)}</article>)}</div></>;
}
function AssetsResult({ design, includedIds, executableMicroKnowledgeIds, titleById, files, sourceRuntime, setProposal }: any) {
  const a = design.assets;
  const availableMicroKnowledgeIds = [...new Set([...a.availableMicroKnowledgeIds, ...executableMicroKnowledgeIds])];
  const desired = (id: string, type: "material" | "micro" | "assignment") => a[type === "material" ? "desiredMaterialKnowledgeIds" : type === "micro" ? "desiredMicroKnowledgeIds" : "desiredAssignmentKnowledgeIds"].includes(id);
  const toggle = (id: string, assetType: "material" | "micro" | "assignment") => setProposal(proposalFor("assets", "调整学习内容计划", [{ type: "setDesiredAsset", nodeId: id, assetType, desired: !desired(id, assetType) }]));
  return <><ResultTitle icon={<FileText/>} step="第 4 步结果" title="学习内容准备情况"/><div className="creator-asset-stats"><span>当前学习资料<strong>{a.materialKnowledgeIds.length} / {includedIds.length}</strong><small>可复用 {a.availableMaterialKnowledgeIds.length}</small></span><span>当前小练习<strong>{a.microKnowledgeIds.length} / {includedIds.length}</strong><small>可用 {availableMicroKnowledgeIds.length}</small></span><span>当前实践任务<strong>{a.assignmentKnowledgeIds.length} / {includedIds.length}</strong><small>可复用 {a.availableAssignmentKnowledgeIds.length}</small></span></div><div className="creator-coverage-table"><div className="head"><b>学习内容</b><b>学习资料</b><b>小练习</b><b>实践任务</b></div>{includedIds.map((id: string) => <div key={id}><strong>{titleById.get(id) ?? id}</strong>{(["material", "micro", "assignment"] as const).map((type) => { const current = a[`${type}KnowledgeIds`].includes(id); const available = type === "micro" ? availableMicroKnowledgeIds.includes(id) : a[`available${type[0].toUpperCase()}${type.slice(1)}KnowledgeIds`].includes(id); const planned = desired(id, type); return <button type="button" key={type} onClick={() => toggle(id, type)} title="调整希望安排的学习内容">{current ? "已包含" : available ? "可用" : planned ? "希望安排" : "缺少"}</button>; })}</div>)}</div><div className="creator-warning"><strong>缺少学习内容不会阻止课程草稿创建</strong><p>{includedIds.length - a.materialKnowledgeIds.length} 项缺学习资料 · {includedIds.length - new Set([...a.microKnowledgeIds, ...availableMicroKnowledgeIds]).size} 项缺小练习 · {includedIds.length - a.assignmentKnowledgeIds.length} 项缺实践任务</p>{files.length ? <p><Upload size={14}/>已选择本次参考资料；当前版本不会自动解析其内容，也不会伪造覆盖关系。</p> : null}{sourceRuntime ? <p>参考课程现有 {sourceRuntime.materials.length} 份学习资料、{sourceRuntime.assignments.length} 个实践任务；上表只把真实映射显示为“可复用”，不会默认复制。</p> : null}</div></>;
}
function DraftResult({ design, includedCount, validation, graphData, runtime, assetAudit }: any) {
  const chapterCount = runtime?.chapters.length ?? design.curriculum.chapters.length; const knowledgeCount = runtime?.curriculumCoverages.length ?? includedCount;
  return <><ResultTitle icon={<FileText/>} step="第 5 步结果" title={runtime ? "已保存的课程草稿" : "课程草稿设计预览"}/><div className="creator-draft-hero"><span className="creator-lifecycle draft">{runtime ? "已保存草稿" : "草稿预览"}</span><h2>{runtime?.course.title ?? design.requirements.goal}</h2><p>{chapterCount} 个篇章 · {knowledgeCount} 个学习内容 · {runtime?.materials.length ?? 0} 份学习资料 · {runtime?.assignments.length ?? 0} 个实践任务</p><div className="creator-validation"><span className={validation.valid ? "pass" : "fatal"}>课程结构 <strong>{validation.valid ? "正常" : "需要修正"}</strong></span><span>学习内容准备 <strong>{assetAudit?.actionability.noExecutableActivities ? "当前不可执行" : assetAudit?.issues.some((item: any) => item.severity === "warning") ? "有缺口提醒" : "正常"}</strong></span></div></div>{assetAudit?.actionability.noExecutableActivities ? <div className="creator-warning"><strong>课程结构已经创建，但当前没有可执行学习活动</strong><p>小练习、学习资料和实践任务目前均为 0；可以继续保存草稿或完成结构创建，但不能把它视为已经可以开始学习。</p>{assetAudit.practice.assignmentCoverageGap ? <p><strong>实践覆盖不足：</strong>当前目标强调实践，但还没有真实实践任务。</p> : null}</div> : assetAudit?.practice.assignmentCoverageGap ? <div className="creator-warning"><strong>实践覆盖仍有缺口</strong><p>{assetAudit.assignments.missingKnowledgeCount} 个学习内容尚无真实实践任务。</p></div> : null}<div className="creator-mini-graph"><CourseGraph graphData={graphData} view="full" focusedChapterId={null} mode="knowledge" selectedId={null} searchMatchId={null} {...graphCallbacks}/></div></>;
}
function PublishResult({ runtime, graphData, assetAudit, validation }: any) {
  return <><ResultTitle icon={<Rocket/>} step="第 6 步结果" title="最终预览与完成检查"/><div className="creator-learner-preview"><header><span className="atlas-kicker">课程预览</span><h2>{runtime.course.title}</h2><p>{runtime.course.description}</p></header><div className="creator-mini-graph"><CourseGraph graphData={graphData} view="full" focusedChapterId={null} mode="knowledge" selectedId={null} searchMatchId={null} {...graphCallbacks}/></div></div><div className="creator-publish-check"><h3>服务端课程检查</h3>{validation?.valid ? <><p className="pass"><Check size={15}/>课程结构正常</p><p className="pass"><Check size={15}/>{validation.knowledgeCount} 个学习内容身份与课程关系有效</p><p className="pass"><Check size={15}/>没有失效的课程关系</p></> : <p>正在读取服务端检查结果…</p>}{assetAudit?.actionability.noExecutableActivities ? <p className="warn">课程结构已经创建，但当前没有可执行学习活动。</p> : null}{assetAudit?.practice.assignmentCoverageGap ? <p className="warn">实践覆盖不足：目标强调实践，但实践任务仍有缺口。</p> : null}{assetAudit?.issues.filter((issue: any) => issue.severity === "warning").map((issue: any) => <p className="warn" key={issue.code}>提醒 · {issue.message}</p>)}<small>学习资料、小练习或实践任务缺失只会提醒，不阻止完成创建。</small></div></>;
}
function ProposalPreview({ proposal, validation, titleById, cancel, apply }: any) {
  const explanation = proposal.kind === "explain" || !proposal.operations.length;
  return <section className="creator-proposal"><header><Sparkles/><span><small>{explanation ? "说明 · 不修改内容" : "提议 · 尚未应用"}</small><h3>{proposal.title}</h3></span><button onClick={cancel} aria-label="关闭"><X size={16}/></button></header><p>{proposal.summary}</p>{explanation ? null : <><div className="creator-proposal-diff">{proposal.operations.map((operation: CourseCreatorOperation, index: number) => <span key={index}>{operationLabel(operation, titleById)}</span>)}</div><div className={validation.valid ? "creator-validation pass" : "creator-validation fatal"}><strong>提议检查：{validation.valid ? "通过" : "未通过"}</strong>{validation.fatal.map((item: string) => <small key={item}>{item}</small>)}</div></>}<div className="creator-actions"><button className="atlas-secondary" onClick={cancel}>{explanation ? "知道了" : "取消"}</button>{explanation ? null : <button className="atlas-primary" disabled={!validation.valid} onClick={apply}>确认并应用</button>}</div></section>;
}
