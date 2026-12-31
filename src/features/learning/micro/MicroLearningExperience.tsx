import { useActivationGuard } from "@/shared/ui/useActivationGuard";
import {MicroPendingError,onMicroResolution} from "./microOutbox";
import { browserFirstRelease } from "@/shared/browser/release";
import { MicroCompletionActions } from "./MicroCompletionOffer";
import type { ActivityChoice } from "./useActivityOffer";
import { useStepObservation } from "./useStepObservation";
import { classMicroReturn, resolveMicroCompletionContext, resolveMicroCompletionPrimary } from "./microCompletionContext";
import { apiRequest } from "@/shared/api/apiClient";
import type { ActionRun } from "@/features/actions/model";
import { formatMicroParam } from "@/features/home/microPresence";
import { buildMaterialDeepLink, resolveKnowledgeMaterialEntries } from "@/features/material/materialNavigation";
import { MicroBody } from "./MicroBody";
import { mechanismFeedback, mechanismMessage } from "@/shared/learning/microMechanisms";
import { NativeInteraction, initialAnswer } from "./NativeInteraction";
import { isTokenLab, tokenLabWasExplored } from "@/shared/learning/tokenLabs";
import { ArrowLeft,ArrowRight,BookOpen,Check,Minimize2,RotateCcw,X } from "lucide-react";
import { useLearningReturn, learningOrigin } from "../progress/useLearningReturn";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import { lazy,Suspense,useId,useCallback,useEffect,useMemo,useRef,useState,type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation,useNavigate,useParams,useSearchParams } from "react-router-dom";
import { applicationServices,refreshLearnerState } from "@/app/services/applicationServices";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import type { MockSession } from "@/features/auth/types";
import { creditedSteps,microReviewSteps,firstMicroReviewStep,previousMicroReviewStep,resolveMicroResumeStep,isMicroReviewSubmissionCorrect,nextMicroReviewStep,resolveMicroLearningReturnTarget,microStepPosition,microStepPositionDetailLabel,microStepPositionLabel,type ClassMicroRequest,type ClassMicroScope,type H5PContentDescriptor,type H5PResult,type MicroInteraction,type MicroLearningAnswer,type MicroLearningRepository,type MicroReviewCursor,type MicroStep,type MicroLearningPath } from "./microLearning";
import { scrollFeedbackIntoView } from "./microFeedbackScroll";
import type { NavigationDecision } from "@/shared/learning/navigation";
import { ObjectShell } from "@/shared/ui/ObjectShell";
import { Pill } from "@/shared/ui/Pill";
import { MicroUnitRail } from "./MicroUnitRail";
import { MicroStepList } from "./MicroStepList";
import "./microImmersive.css";

const H5PPlayer=lazy(()=>import("./H5PInteraction").then((module)=>({default:module.H5PInteraction})));
const hasAnswer=(answer:MicroLearningAnswer)=>Array.isArray(answer)?answer.length>0&&answer.every((item)=>typeof item!=="string"||Boolean(item.trim())):typeof answer==="object"?answer.executed>0:Boolean(answer);

const microKindLabel: Record<MicroStep["kind"], string> = {
  challenge: "挑战", feedback: "反馈", explanation: "讲解", interaction: "互动", application: "应用", check: "检查", summary: "小结"
};

function useClassMicroPath(repository:MicroLearningRepository,owner:string|undefined,request:{
  accessId:string|null;courseId?:string;pointId:string;pathId?:string;revision:string|null;actionRunId?:string
}) {
  const {accessId,courseId,pointId,pathId,revision,actionRunId}=request;
  // Only a class-private path can identify an old class link by itself.
  // The server must still find exactly one authorized issuance for it.
  const candidate=accessId===null && !actionRunId && courseId && pathId
    ? repository.getPath(pointId,{courseId,pathId,mode:"learn"}):null;
  const legacy=candidate?.classEdition===true;
  const version=revision??(legacy?String(candidate.revision):null);
  const key=JSON.stringify([owner,accessId,courseId,pointId,pathId,version,actionRunId,legacy]);
  const scope=useMemo<ClassMicroRequest|undefined>(()=>
    owner && (accessId || legacy) && courseId && pathId && !actionRunId && version && /^[1-9]\d*$/.test(version)
      ? {classAccessId:accessId??undefined,contextCourseId:courseId,expectedRevision:Number(version)}:undefined,
    [accessId,actionRunId,courseId,legacy,owner,pathId,version]);
  const [result,setResult]=useState<{key:string;path:MicroLearningPath|null;scope?:ClassMicroScope}>();
  useEffect(()=>{
    const read=repository.readClassPath?.bind(repository);
    if(!scope || !owner || !pathId || !read)return;
    let generation=0;
    const check=()=>{
      const load=++generation;
      void read(owner,pathId,scope).then(({path:item,scope:resolved})=>{
        if(load!==generation)return;
        const valid=item.knowledgeId===pointId && item.status==="published" && item.mode==="learn" &&
          (item.courseId===courseId && item.scope==="course" || !item.courseId && item.scope==="global" && !item.classEdition);
        setResult({key,path:valid?item:null,scope:valid?resolved:undefined});
      }).catch(()=>{if(load===generation)setResult({key,path:null});});
    };
    check();
    window.addEventListener("focus",check);
    return ()=>{generation++;window.removeEventListener("focus",check);};
  },[courseId,key,owner,pathId,pointId,repository,scope]);
  return {scope:result?.key===key?result.scope:undefined,requested:accessId!==null || legacy,loading:!!scope && !!repository.readClassPath && result?.key!==key,
    path:result?.key===key?result.path:null};
}

export function MicroLearningExperience({session,onLogout,repository}:{session:MockSession|null;onLogout():void;repository:MicroLearningRepository}) {
  const navigate=useNavigate(),location=useLocation(),{knowledgeId=""}=useParams(),[searchParams]=useSearchParams();
  const courseId=searchParams.get("courseId")??undefined;
  const standalone=!courseId && searchParams.get("standalone")==="1";
  const pinnedRevision=standalone || courseId ? searchParams.get("revision") : null;
  const actionRunId = searchParams.get("actionRunId") || undefined;
  const requestedPathId = searchParams.get("pathId") || (typeof location.state?.microPathId === "string" ? location.state.microPathId : undefined);
  const {requested:classRequested,path:classPath,scope:classScope,loading:classLoading}=useClassMicroPath(repository,session?.userId,{
    accessId:searchParams.get("classAccessId"),courseId,pointId:knowledgeId,pathId:requestedPathId,revision:pinnedRevision,actionRunId
  });
  const requestedUnitId = searchParams.get("unitId") || undefined;
  const requestedStepId = searchParams.get("stepId") || undefined;
  const actionScope=JSON.stringify([session?.userId,courseId,actionRunId,requestedPathId]);
  const [runProgress, setActionProgress] = useState<{ scope:string;stepIds: string[]; complete: boolean } | null>(null);
  const actionProgress=runProgress?.scope===actionScope?runProgress:null;
  const [footerMount,setFooterMount]=useState<HTMLDivElement|null>(null);
  const [actionError, setActionError] = useState("");
  const recommendationDecisionId = !classRequested && typeof location.state?.recommendationDecisionId === "string" ? location.state.recommendationDecisionId : undefined;
  const [saveNote,setSaveNote]=useState<string>();
  const [revision,setRevision]=useState(0),[navigationAttempt,setNavigationAttempt]=useState(0),[pinned,setPinned]=useState<MicroReviewCursor|null>(null),[reviewCursor,setReviewCursor]=useState<MicroReviewCursor|null>(null),[busy,setBusy]=useState(false),[navigationDecision,setNavigationDecision]=useState<NavigationDecision|null>(null),[navigationError,setNavigationError]=useState(false),[navigationLoading,setNavigationLoading]=useState(false),[startError,setStartError]=useState(false);
  useEffect(()=>repository.subscribe(()=>setRevision((value)=>value+1)),[repository]);
  const pathCandidates=useMemo(()=>repository.listPathsForKnowledge(knowledgeId,{mode:"learn"}).filter(candidate=>!candidate.classEdition),[knowledgeId,repository,revision]);
  const path=useMemo(()=>{
    if(classRequested)return classPath;
    if(actionRunId && (!courseId || !requestedPathId))return null;
    if(standalone) {
      const item=pathCandidates.find(p=>p.id===requestedPathId && !p.courseId && p.scope==="global" && p.status==="published");
      return item && (pinnedRevision===null || String(item.revision)===pinnedRevision) ? item : null;
    }
    if(requestedPathId) {
      // Action eligibility and its pinned path are verified against the run.
      // A course selected for that Action may have a different Learn segment.
      const item=repository.getPath(knowledgeId,{courseId:actionRunId?undefined:courseId,mode:"learn",pathId:requestedPathId});
      if(actionRunId && (!courseId || !item || item.classEdition || item.status!=="published" ||
        item.id!==requestedPathId || item.knowledgeId!==knowledgeId ||
        !(item.courseId===courseId && item.scope==="course" || !item.courseId && item.scope==="global" ||
          item.referenceCourseIds?.includes(courseId))))return null;
      if(pinnedRevision===null)return item;
      const member=item && ((item.courseId===courseId && item.scope==="course") ||
        (!!courseId && !item.courseId && item.scope==="global" && !item.classEdition));
      return item && member && item.status==="published" && String(item.revision)===pinnedRevision ? item : null;
    }
    if(pinnedRevision!==null)return null;
    if(courseId)return repository.getPath(knowledgeId,{courseId,mode:"learn"});
    // A direct link without Course context must resolve uniquely; otherwise
    // the page asks which real 小练习 the learner means.
    return pathCandidates.length===1?pathCandidates[0]:null;
  },[classRequested,classPath,actionRunId,courseId,knowledgeId,pathCandidates,repository,requestedPathId,standalone,pinnedRevision]);
  const runPathId=path?.id;
  useEffect(() => {
    let live = true; setActionProgress(null); setActionError("");
    if (actionRunId && courseId && runPathId) void apiRequest<{ run: ActionRun; microStepIds: string[] }>(`/api/edge-actions?courseId=${encodeURIComponent(courseId)}&runId=${encodeURIComponent(actionRunId)}`).then(async value => {
      if(!live)return;
      if (value.run.micro_path_id !== runPathId || value.run.execution_snapshot.targetId !== knowledgeId || value.run.status === 'cancelled') throw new Error('该小练习与行动执行记录不匹配。');
      if (value.run.status !== 'completed') await apiRequest('/api/edge-actions', { method: 'POST', body: JSON.stringify({ action: 'transition', runId: actionRunId, operation: 'start' }) });
      if (live) setActionProgress({ scope:actionScope,stepIds: value.microStepIds, complete: value.run.status === 'completed' });
    }).catch(error => { if (live) setActionError(error instanceof Error ? error.message : '无法读取行动执行记录'); });
    return () => { live = false; };
  }, [actionRunId, courseId, runPathId, knowledgeId, actionScope]);
  const launched = location.state?.activityChoice as ActivityChoice | undefined;
  const choice = !classRequested && launched?.pathId === path?.id && launched?.decisionId === recommendationDecisionId ? launched : undefined;
  const owningCourse=useMemo(()=>{
    if(standalone)return undefined;
    const pathCourseId=courseId??path?.courseId;
    if(pathCourseId)return applicationServices.courseRepository.getCourse(pathCourseId);
    return applicationServices.courseRepository.listCourseRuntimes().find(runtime=>runtime.curriculumCoverages.some(coverage=>coverage.nodeId===knowledgeId));
  },[courseId,knowledgeId,path?.courseId,revision,standalone]);
  const sourceTarget=resolveMicroLearningReturnTarget(location.state,courseId);
  const classReturn=classMicroReturn(sourceTarget,classRequested || path?.classEdition);
  const returnTarget=classReturn?.href ?? sourceTarget;
  const returnState=location.state?.returnTo===returnTarget ? location.state.returnState : undefined;
  const exit=useLearningReturn(returnTarget);
  const progress=path&&!actionRunId?repository.getPathProgress(path.id):undefined;
  const actionReady = !actionRunId || Boolean(actionProgress);
  const [startAttempt, setStartAttempt] = useState(0);
  useEffect(() => {
    setStartError(false);
    if (!path || actionRunId || !actionReady || progress?.status === "completed" || progress?.status === "in_progress") return;
    let active = true;
    const start = classScope ? repository.start(path.id, courseId, classScope) : repository.start(path.id, courseId);
    void start.catch(() => { if (active) setStartError(true); });
    return () => { active = false; };
  }, [courseId, classScope, path, progress?.status, repository, actionReady, actionRunId, startAttempt]);
  useEffect(()=>{
    let active=true;
    setNavigationDecision(null);setNavigationError(false);setNavigationLoading(false);
    if(session&&courseId&&!classReturn?.href&&!actionRunId&&progress?.status==="completed"&&!pinned) {
      setNavigationLoading(true);
      void applicationServices.learnerStateService.getNavigation(courseId).then((decision)=>{if(active)setNavigationDecision(decision);}).catch(()=>{if(active)setNavigationError(true);}).finally(()=>{if(active)setNavigationLoading(false);});
    }
    return()=>{active=false;};
  },[classReturn?.href,courseId,knowledgeId,navigationAttempt,pinned,progress?.status,session,actionRunId]);
  useEffect(()=>{
    const reviewPath = path && location.state?.reviewPathId === path.id && !actionRunId && !requestedStepId
      && repository.getPathProgress(path.id)?.status === "completed";
    const requested = path && !actionRunId && requestedUnitId && requestedStepId && creditedSteps(path,repository).has(requestedStepId)
      ? microReviewSteps(path).find(item => item.unitId===requestedUnitId && item.stepId===requestedStepId) : null;
    setReviewCursor(requested ?? (reviewPath ? microReviewSteps(path)[0] ?? null : null));
    setPinned(null);
  },[path?.id,path?.revision,session?.userId,actionRunId,requestedUnitId,requestedStepId,location.state?.reviewPathId,repository]);
  const actionSteps = path && actionRunId ? microReviewSteps(path) : [];
  const credited=actionRunId?new Set(actionProgress?.stepIds):undefined;
  const completedStepIds=credited?new Set(actionSteps.filter(item=>credited.has(item.stepId)).map(item=>item.stepId)):undefined;
  const actionCursor = actionSteps.find(cursor => !completedStepIds?.has(cursor.stepId)) ?? actionSteps[actionSteps.length - 1];
  const formalUnit=path?.units.find((item)=>item.id===(pinned?.unitId??actionCursor?.unitId??progress?.currentUnitId))??path?.units[0];
  const formalStep=formalUnit?(pinned?formalUnit.steps.find((item)=>item.id===pinned.stepId):actionCursor?formalUnit.steps.find(item=>item.id===actionCursor.stepId):resolveMicroResumeStep(formalUnit,repository.getUnitProgress(formalUnit.id),progress?.currentStepId)):undefined;
  const unit=reviewCursor?path?.units.find((item)=>item.id===reviewCursor.unitId):formalUnit;
  const step=reviewCursor?unit?.steps.find((item)=>item.id===reviewCursor.stepId):formalStep;
  const acceptStepAction = useActivationGuard(step?.id);

  useEffect(()=>{
    if(typeof window==="undefined")return;
    function onKeyDown(event:KeyboardEvent){if(!event.repeat && shouldHandleShellEscape(event)){event.preventDefault();exit();}}
    window.addEventListener("keydown",onKeyDown);
    return()=>window.removeEventListener("keydown",onKeyDown);
  },[exit]);
  const context=session?{workspace:"learning" as const,experienceMode:"learn" as const,userRole:session.role,capabilities:session.capabilities,...(owningCourse?{courseId:owningCourse.course.id}:{}),knowledgeId}:undefined;
  const complete=useCallback(async(unitId:string,stepId:string,submission?:Parameters<MicroLearningRepository["completeStep"]>[3],clientDurationMs?:number,visit?:{visitId:string;hintSeen:boolean})=>{
    if(!path)return false;
    setBusy(true);setPinned({unitId,stepId});
    try { const result=await repository.completeStep(path.id,unitId,stepId,submission,courseId,{decisionId:recommendationDecisionId,clientDurationMs,actionRunId,choiceId:choice?.eventId,...visit,...classScope});if(actionRunId)setActionProgress(current=>current?.scope===actionScope?{scope:actionScope,stepIds:result.actionStepIds??[],complete:result.completed}:current);if(result.correct&&session&&(!browserFirstRelease||actionRunId))await refreshLearnerState(session.userId);return result.correct; }
    finally { setBusy(false); }
  },[courseId,classScope,path,repository,session,recommendationDecisionId,actionRunId,choice?.eventId,actionScope]);
  if(classRequested && !path)return <MicroShellFallback title={classLoading?"正在核对班级发放…":"班级小练习不可用"}
    body={classLoading?"正在读取指定版本。":"请返回原班级课程，重新选择获准的发放版本并核对前置学习要求。"} onBack={exit}/>;
  if(actionRunId&&!path)return <MicroShellFallback title="无法继续本次行动" body="这份小练习与当前行动不匹配，请返回行动核对。" onBack={exit}/>;
  if(actionRunId&&!actionProgress)return <MicroShellFallback title={actionError?'无法继续本次行动':'正在读取本次行动…'} body={actionError||'正在核对执行资源和起点能力。'} onBack={exit}/>;
  if(!path&&(standalone || pinnedRevision!==null || courseId && repository.issuedPoint?.(courseId,knowledgeId)))return <MicroShellFallback title="小练习版本不可用" body="请返回学习点，核对当前可学习的版本。" onBack={exit}/>;
  if(!path&&pathCandidates.length>1)return <MicroShellFallback title="选择一个小练习" body={`这个学习点有 ${pathCandidates.length} 份已发布的小练习，请选择一份继续。`} note="请选择一份小练习；选择前不会记录进度。" onBack={exit}>
    <div className="micro-unsupported-choices">{pathCandidates.map(candidate=><button key={candidate.id} type="button" className="atlas-secondary" onClick={()=>navigate(`/learn/micro/${encodeURIComponent(knowledgeId)}?pathId=${encodeURIComponent(candidate.id)}${candidate.courseId?`&courseId=${encodeURIComponent(candidate.courseId)}`:""}`)}><span>{candidate.title}<small>{candidate.courseId?applicationServices.courseRepository.getCourse(candidate.courseId)?.course.title??"课程小练习":"小练习"} · 约 {candidate.estimatedMinutes} 分钟</small></span><ArrowRight size={15}/></button>)}</div>
  </MicroShellFallback>;
  if(!path)return <MicroShellFallback title="该知识暂不支持小练习" body="当前还没有已发布的 MicroLearningPath。你仍然可以返回来源，或继续查看关联课件。" onBack={exit}/>;
  if(!unit||!step||!formalUnit||!formalStep)return <MicroShellFallback title="该小练习内容尚未完整发布" body="这条学习内容还没有完整发布。" onBack={exit}/>;
  const total=path.units.reduce((sum,item)=>sum+item.steps.length,0);
  const formalCompleted=actionRunId?Boolean(actionProgress?.complete):progress?.status==="completed";
  const actionUnits=completedStepIds?new Map(path.units.map(item=>{
    const count=item.steps.filter(current=>completedStepIds.has(current.id)).length;
    const status=count===0?"not_started":count===item.steps.length?"completed":"in_progress";
    return [item.id,status] as const;
  })):undefined;
  const learnedSteps=completedStepIds??creditedSteps(path,repository);
  const completedCount=learnedSteps.size;
  const showCompleted=formalCompleted&&!pinned&&!reviewCursor;
  const completionActions=classReturn ? [] : resolveMicroCompletionContext({knowledgeId,runtime:courseId?applicationServices.courseRepository.getCourse(courseId):undefined,decision:navigationDecision,actionExecution:Boolean(actionRunId),hasMicro:(nodeId)=>Boolean(repository.getPath(nodeId,{courseId,mode:"learn"}))});
  const materialCourse = path.courseId ? applicationServices.courseRepository.getCourse(path.courseId) : owningCourse;
  const readingMaterials = step.kind === "explanation" && materialCourse
    ? resolveKnowledgeMaterialEntries(materialCourse, knowledgeId)
    : [];
  const completionPrimary=classReturn ?? resolveMicroCompletionPrimary({actions:completionActions,courseId,returnTo:returnTarget});
  const currentStepPosition=microStepPosition(path,unit.id,step.id);

  function learnedPrevious(cursor:MicroReviewCursor) {
    const prior=previousMicroReviewStep(path!,cursor);
    return prior && learnedSteps.has(prior.stepId) ? prior : null;
  }
  const previous=learnedPrevious({unitId:unit.id,stepId:step.id});
  const nextReview=()=>{if(!reviewCursor)return;const next=nextMicroReviewStep(path,reviewCursor);setReviewCursor(next&&learnedSteps.has(next.stepId)&&!((!formalCompleted||pinned)&&next.unitId===formalUnit.id&&next.stepId===formalStep.id)&&!(next.unitId===progress?.currentUnitId&&next.stepId===progress?.currentStepId&&!formalCompleted)?next:null);};
  const courseTitle=owningCourse?.course.title;
  // The conversation runner has no class grant or action-run context.
  const minimize=()=>{
    const micro=formatMicroParam({knowledgeId,pathId:path.id,courseId});
    navigate(`/?${new URLSearchParams({micro,view:"side"})}`,{replace:true,state:{
      microAddress:micro,microRevision:pinnedRevision,activityChoice:choice,recommendationDecisionId,
      returnTo:location.state?.returnTo===returnTarget ? returnTarget : undefined,returnState
    }});
  };
  const shellTools = <>
    {!classRequested && !path.classEdition && !actionRunId &&
      <button type="button" className="ef-micro-icon" onClick={minimize} aria-label="缩小为侧面板" title="缩小为侧面板"><Minimize2 size={16} aria-hidden="true" /></button>}
    <button type="button" className="ef-micro-icon" onClick={exit} aria-label="退出小练习"><X size={16} aria-hidden="true" /></button>
  </>;
  const footerMeta = <div className="ef-micro-foot-progress" aria-label={actionRunId ? `本次行动进度 ${completedCount}/${total}` : `${browserFirstRelease ? "本机" : "正式"}学习进度 ${completedCount}/${total}`}>
    <span className="ef-micro-segments" aria-hidden="true">{path.units.map((item) => {
      const unitProgress = actionUnits ? actionUnits.get(item.id) : repository.getUnitProgress(item.id)?.status;
      return <i key={item.id} data-state={unitProgress === "completed" ? "done" : item.id === unit.id ? "now" : "todo"} />;
    })}</span>
    <span>{currentStepPosition ? microStepPositionLabel(currentStepPosition) : `共 ${path.units.length} 个单元`}</span>
    {actionRunId ? <span>本次行动 · {completedCount} / {total}</span> : null}
  </div>;
  const stage = <div className="ef-micro-stage">
    <div className="ef-micro-content">
    {startError ? <div className="micro-feedback retry" role="alert">学习尚未成功启动；当前步骤不会被记录。<button type="button" onClick={() => setStartAttempt(value => value + 1)}>重试启动</button></div> : null}
    {showCompleted ? <section className="micro-step-complete">
      <MicroStepList path={path} repository={repository} completedStepIds={completedStepIds} onSelect={(unitId, stepId) => setReviewCursor({ unitId, stepId })} />
      <MicroCompletionActions primary={completionPrimary} actions={completionActions} decision={navigationDecision}
        choice={choice} courseId={courseId} returnTo={returnTarget} onReturn={exit}
        loading={navigationLoading} error={navigationError} onRetry={() => setNavigationAttempt(value => value + 1)} />
      {(navigationLoading || choice?.posttest || completionPrimary.href!==returnTarget) &&
        <div className="micro-completion-footer"><button className="atlas-secondary" onClick={exit}>{classReturn?.title ?? (returnTarget.startsWith("/courses/") ? "返回课程" : "返回来源")}<ArrowRight size={15} /></button></div>}
    </section> : null}
    {!showCompleted ? <>
      {materialCourse && readingMaterials.length > 0 && <nav className="micro-source-materials" aria-label="本节阅读资料">
        {readingMaterials.map(entry => <button key={entry.materialId} className="atlas-secondary" onClick={() => navigate(
          buildMaterialDeepLink({ courseId: materialCourse.course.id, materialId: entry.materialId, segmentId: entry.segmentId }),
          { state: { returnTo: location.pathname + location.search, learningOrigin: learningOrigin(location.pathname + location.search), returnState: { returnTo: returnTarget, returnState, microPathId: path.id, activityChoice:choice,recommendationDecisionId } } }
        )}><BookOpen size={15} />阅读《{entry.materialTitle}》</button>)}
      </nav>}
      {!formalCompleted || pinned ? <div hidden={Boolean(reviewCursor)} className="micro-step-slot"><MicroStepPanel acceptStepAction={acceptStepAction} classScope={classScope} choiceId={choice?.eventId} contextCourseId={courseId} variant="immersive" footerMount={footerMount} footerMeta={footerMeta} key={`${actionRunId ?? "learning"}:${path.id}:${formalStep.id}`} path={path} unitId={formalUnit.id} step={formalStep} repository={repository} session={session} onSaveNote={setSaveNote} review={false} active={!reviewCursor} busy={busy} previous={learnedPrevious({ unitId: formalUnit.id, stepId: formalStep.id })} onBack={(cursor) => setReviewCursor(cursor)} onNext={() => setPinned(null)} onReturn={() => setReviewCursor(null)} onComplete={(submission, duration,visit) => complete(formalUnit.id, formalStep.id, submission, duration,visit)} /></div> : null}
      {reviewCursor ? <MicroStepPanel acceptStepAction={acceptStepAction} classScope={classScope} choiceId={choice?.eventId} contextCourseId={courseId} variant="immersive" footerMount={footerMount} footerMeta={footerMeta} key={`review:${path.id}:${step.id}`} path={path} unitId={unit.id} step={step} repository={repository} session={session} review active busy={busy} previous={previous} onBack={setReviewCursor} onNext={nextReview} onReturn={() => setReviewCursor(null)} /> : null}
    </> : null}
    </div>
  </div>;
  return <main className="micro-learning-page ef-micro-page">
    <ObjectShell size="immersive" className="ef-micro-shell" icon={<BookOpen size={18} />} title={showCompleted ? `${path.title}` : step.title} kicker={showCompleted ? <span>小练习 · 路径已完成</span> : <span>小练习 · {path.title}</span>} context={courseTitle?<span>{courseTitle}</span>:undefined} badge={showCompleted ? <Pill tone="ok">已完成</Pill> : <Pill tone="quiet">约 {path.estimatedMinutes} 分钟</Pill>} tools={shellTools} stage={stage} footer={showCompleted ? undefined : <div ref={setFooterMount} className="ef-micro-foot-host" />} inspector={<MicroUnitRail saveNote={reviewCursor?"复习不会改写原进度。":!session?"匿名体验不保存进度。":
        busy?"正在保存…":showCompleted?"本路径已完成。":saveNote} path={path} currentUnitId={unit.id} repository={repository} actionUnits={actionUnits} />} inspectorTitle="单元路径" />
    <EduFlowAssistant context={context ? { ...context, presentation: actionRunId ? "micro-action" : "micro-learning", actionRunId, microPathId: path.id, microUnitId: unit.id, microStepId: step.id } : undefined} locked={!session} contextLabel={path.title} />
  </main>;
}

export function MicroStepPanel({acceptStepAction,classScope,choiceId,contextCourseId,path,unitId,step,repository,session,review,active,busy,previous,onBack,onNext,onReturn,onComplete,variant="card",footerMount=null,footerMeta,progressLabel,inlineFormActions,onFeedbackShown,onSaveNote}:{acceptStepAction?:ReturnType<typeof useActivationGuard>;classScope?:ClassMicroScope;choiceId?:string;contextCourseId?:string;path:MicroLearningPath;unitId:string;step:MicroStep;repository:MicroLearningRepository;session:MockSession|null;review:boolean;active:boolean;busy:boolean;previous:MicroReviewCursor|null;onBack(cursor:MicroReviewCursor):void;onNext():void;onReturn():void;onComplete?(submission?:Parameters<MicroLearningRepository["completeStep"]>[3],durationMs?:number,visit?:{visitId:string;hintSeen:boolean}):Promise<boolean>;variant?:"card"|"immersive";footerMount?:HTMLElement|null;footerMeta?:ReactNode;progressLabel?:ReactNode;inlineFormActions?:ReactNode;onFeedbackShown?():void;onSaveNote?(note?:string):void}) {
  const [answer,setAnswer]=useState<MicroLearningAnswer>(()=>initialAnswer(step.interaction)),[touched,setTouched]=useState(false),[grading,setGrading]=useState<"success"|"retry"|"error"|"pending"|"conflict"|null>(null),[whyOpen,setWhyOpen]=useState(false);
  useEffect(()=>{
    onSaveNote?.(grading==="success"?"进度已保存。":grading==="pending"?"待同步，尚未计入进度。":
      grading==="error"?"保存失败，请重试。":grading==="conflict"?"提交无法核验，请重新打开。":undefined);
  },[grading,onSaveNote]);
  const [pendingKey,setPendingKey]=useState<string>();
  useEffect(()=>{
    if(grading==="pending" && pendingKey && session?.userId)return onMicroResolution(pendingKey,setGrading,session.userId);
  },[grading,pendingKey,session?.userId]);
  const observation=useStepObservation(active && !review && path.revision ? session?.userId : undefined,contextCourseId ?? path.courseId,path.id,path.revision ?? 0,step.id,whyOpen,choiceId,classScope?.classAccessId);
  const inFlight=useRef(false),interaction=step.interaction,feedbackRef=useRef<HTMLDivElement>(null),lastFeedbackRef=useRef<string|null>(null);
  // Client-reported visible elapsed time only; never used as an attainment signal.
  const elapsed=useRef({total:0,since:performance.now()});
  useEffect(()=>{if(!active)return;elapsed.current.since=performance.now();return()=>{elapsed.current.total+=performance.now()-elapsed.current.since;};},[active]);
  const mechanism=interaction&&(interaction.type==="flow-execution"||interaction.type==="simulation"||interaction.type==="data-transform")?interaction:undefined;
  const result=mechanism?mechanismFeedback(mechanism,answer):undefined;
  const completeCurrent=async(submission?:Parameters<MicroLearningRepository["completeStep"]>[3])=>{
    if(!active||inFlight.current||busy||grading==="pending"||(!review&&grading==="success"))return;
    const value=submission??(interaction?answer:undefined);
    if(review){setGrading(isMicroReviewSubmissionCorrect(interaction,value)?"success":"retry");return;}
    inFlight.current=true;
    try{const duration=Math.min(86400000,Math.round(elapsed.current.total+performance.now()-elapsed.current.since));setGrading(await onComplete?.(value,duration,observation.current)?"success":"retry");elapsed.current={total:0,since:performance.now()};}catch(error){if(error instanceof MicroPendingError){setPendingKey(error.key);setGrading("pending");}else setGrading("error");}finally{inFlight.current=false;}
  };
  const concreteFeedback=mechanism&&result?mechanismMessage(mechanism,result):interaction?.type==="categorize"&&Array.isArray(answer)?interaction.items.flatMap((item,index)=>answer[index]!==interaction.correctCategories[index]?[`「${item.label}」应归入「${interaction.correctCategories[index]}」。`]:[]).join(" "):interaction?.type==="ordering"&&Array.isArray(answer)?`第 ${interaction.correctOrder.findIndex((item,index)=>item!==answer[index])+1} 个位置不符合顺序。`:undefined;
  const lab = isTokenLab(interaction) ? interaction : undefined;
  const labReady = lab ? tokenLabWasExplored(lab, answer) : false;
  const acknowledgment=lab?"已记录本次观察":mechanism?.mode==="explore"?"演示已执行":interaction?"判断正确":"已浏览本页";
  const feedback=grading==="success"?(step.successFeedback??(review?`${acknowledgment}；复习结果不会改写原进度。`:session?`${acknowledgment}，进度已保存。`:`${acknowledgment}；本次匿名体验不会保存进度。`)):grading==="retry"?(concreteFeedback||step.retryFeedback||"答案尚未满足完成条件，请重试。"):grading==="conflict"?"本次提交无法核验，请重新打开当前学习点。":grading==="pending"?"已保存在本机，联网后将自动核验。同步前不计入学习进度。":grading==="error"?"保存失败，进度没有被推进。请重试。":null;
  const feedbackKey=feedback?`${grading}:${typeof feedback==="string"?feedback:JSON.stringify(feedback)}`:null;
  useEffect(() => {
    const previous=lastFeedbackRef.current;
    lastFeedbackRef.current=feedbackKey;
    if(!feedbackKey||previous===feedbackKey)return;
    // Scroll exactly once, after this feedback has committed. Subsequent
    // manual scrolling is never overridden.
    const frame=window.requestAnimationFrame(()=>{onFeedbackShown?.();const node=feedbackRef.current;if(node)scrollFeedbackIntoView(node);});
    return()=>window.cancelAnimationFrame(frame);
  },[feedbackKey,onFeedbackShown]);
  const demonstration=step.kind==="explanation"||step.kind==="summary";
  const position=microStepPosition(path,unitId,step.id);
  const immersive=variant==="immersive";
  // Data-driven explanation: do not repeat the body when the only available
  // explanation is the same content the learner is already reading.
  const whyContent=[mechanism?.teaching?.explanation,step.retryFeedback].find(content=>
    (typeof content === "string" ? content.trim() : content?.content?.length) && JSON.stringify(content)!==JSON.stringify(step.body));
  const explanationId=useId();
  const explanation=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!active || !whyOpen || !whyContent) return;
    const frame=window.requestAnimationFrame(()=>{ if(explanation.current)scrollFeedbackIntoView(explanation.current); });
    return ()=>window.cancelAnimationFrame(frame);
  },[active,whyOpen,whyContent]);
  // Move a repeated retry into the open explanation rather than rendering it twice.
  const whyMatchesFeedback=Boolean(whyContent&&feedback&&JSON.stringify(whyContent)===JSON.stringify(feedback));
  const visibleFeedback=whyOpen && whyMatchesFeedback ? null : feedback;
  const whyButton=whyContent?<button className="atlas-secondary" aria-expanded={whyOpen} aria-controls={whyOpen ? explanationId : undefined} onClick={()=>setWhyOpen((value)=>!value)}>{whyOpen?"收起解释":"为什么？"}</button>:null;
  const previousButton=!previous?null:<button className="atlas-secondary" disabled={busy} onClick={()=>previous&&onBack(previous)}><ArrowLeft size={15}/>上一步</button>;
  const primaryActions=grading==="pending"?<button className="atlas-primary" disabled>待同步</button>:review?<>{interaction&&!lab&&!demonstration&&interaction.type!=="h5p"?<button className="atlas-secondary" disabled={!hasAnswer(answer)} onClick={()=>void completeCurrent()}>检查答案</button>:null}<button className="atlas-primary" onClick={onNext}>下一步<ArrowRight size={15}/></button></>:grading==="success"?<button className="atlas-primary" disabled={busy} onClick={onNext}>下一步<ArrowRight size={15}/></button>:interaction?.type==="h5p"?<button className="atlas-primary" disabled>完成互动后继续<ArrowRight size={15}/></button>:lab?<button className="atlas-primary" disabled={busy||!labReady} onClick={()=>void completeCurrent()}>{busy?"保存中…":"记录观察"}<ArrowRight size={15}/></button>:<button className="atlas-primary" disabled={busy||Boolean(interaction&&(!hasAnswer(answer)||((interaction.type==="parameter-lab"||interaction.type==="matrix-tensor")&&!touched)))} onClick={()=>void completeCurrent()}>{busy?"保存中…":interaction&&!demonstration?"检查答案":"标记已读"}<ArrowRight size={15}/></button>;
  // Left: persisted progress. Right: secondary controls first, primary last.
  const footerContent=<><div className="ef-micro-foot-left">{immersive?footerMeta:<span className="ef-micro-foot-progress-text">{progressLabel}</span>}{inlineFormActions}</div><span className="ef-micro-foot-actions"
    onKeyDownCapture={event => {
      if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
    }}
    onClickCapture={event => {
      if (acceptStepAction && !acceptStepAction(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>{previousButton}{whyButton}{primaryActions}</span></>;
  return <article className={immersive?`micro-step micro-step--immersive micro-step-${grading??"active"}`:`micro-card micro-step-${grading??"active"}`}><span className="atlas-kicker">{review?"复习 · ":""}{position?microStepPositionDetailLabel(position):`第 ${(path.units.find((unit)=>unit.id===unitId)?.position??0)+1} 单元`} · {microKindLabel[step.kind]}</span><h1>{step.title}</h1><MicroBody body={step.body}/>
    {review?<div className="micro-review-banner"><span>回看中 · 正式进度保持不变</span><button type="button" onClick={onReturn}>返回当前进度</button></div>:null}
    {interaction?.type==="h5p"?<H5PStep classScope={classScope} repository={repository} pathId={path.id} unitId={unitId} stepId={step.id} interaction={interaction} onResult={(eventId,result,loaded)=>void completeCurrent({kind:"h5p-result",contentRef:interaction.contentRef,eventId,result,
      ...(loaded.contentRevision ? {contentRevision:loaded.contentRevision,packageHash:loaded.packageHash,completionPolicy:loaded.completionPolicy} : {})})}/>:interaction?<NativeInteraction step={step} answer={answer} completed={!active||(!review&&grading==="success")} revealed={grading==="success"||grading==="retry"} demonstration={demonstration} onAnswer={(value)=>{setAnswer(value);setTouched(true);setGrading(null);}}/>:null}
    {immersive
      ? (visibleFeedback?<div key="micro-step-feedback" ref={feedbackRef} className={`micro-feedback ${grading==="success"?"success":"retry"}`} role="status" aria-live="polite"><MicroBody body={visibleFeedback}/></div>:null)
      : <div className="micro-feedback-slot" role="status" aria-live="polite">{visibleFeedback?<div key="micro-step-feedback" ref={feedbackRef} className={`micro-feedback ${grading==="success"?"success":"retry"}`}><MicroBody body={visibleFeedback}/></div>:null}</div>}
    {whyOpen&&whyContent?<div id={explanationId} ref={explanation} role="region" aria-label="步骤解释" className="micro-inline-explanation"><strong>{whyMatchesFeedback ? "本次作答说明" : "步骤解释"}</strong><MicroBody body={whyContent}/></div>:null}
    {!active ? null : footerMount ? createPortal(<div className="ef-micro-foot">{footerContent}</div>,footerMount) : <footer style={review ? { marginTop: "var(--sp-20)" } : undefined}>{footerContent}</footer>}
  </article>;
}

function MicroShellFallback({title,body,onBack,children,note="当前内容暂时无法学习；本步骤不会被跳过。"}:{title:string;body:string;onBack():void;children?:ReactNode;note?:string}) {
  const navigate=useNavigate();
  return <main className="micro-learning-page ef-micro-page"><ObjectShell size="immersive" className="ef-micro-shell" title={title} kicker="小练习" context="沉浸学习" tools={<button type="button" className="ef-micro-icon" onClick={onBack} aria-label="退出小练习"><X size={16}/></button>} stage={<Unsupported title={title} body={body} onBack={onBack}>{children}</Unsupported>} inspector={<div className="ef-micro-rail"><p className="ef-micro-rail-note">{note}</p><button type="button" className="ef-micro-rail-link" onClick={()=>navigate("/")}>返回首页</button></div>} inspectorTitle="单元路径"/></main>;
}

function Unsupported({title,body,onBack,children}:{title:string;body:string;onBack():void;children?:ReactNode}) { return <section className="micro-unsupported"><button className="micro-unsupported-back" onClick={onBack}><ArrowLeft size={16}/>返回</button><div><span className="atlas-kicker">小练习</span><h1>{title}</h1><p>{body}</p>{children}<button className="atlas-primary" onClick={onBack}>返回来源<ArrowRight size={15}/></button></div></section>; }

function H5PStep({classScope,repository,pathId,unitId,stepId,interaction,onResult}:{classScope?:ClassMicroScope;repository:MicroLearningRepository;pathId:string;unitId:string;stepId:string;interaction:Extract<MicroInteraction,{type:"h5p"}>;onResult(eventId:string,result:H5PResult,loaded:H5PContentDescriptor):void}) {
  const [descriptor,setDescriptor]=useState<H5PContentDescriptor|null>(null),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let live=true;setDescriptor(null);setError(false);void repository.resolveH5PContent(pathId,unitId,stepId,interaction.contentRef,classScope).then((value)=>{if(live)setDescriptor(value);}).catch(()=>{if(live)setError(true);});return()=>{live=false;};},[attempt,classScope,interaction.contentRef,pathId,repository,stepId,unitId]);
  if(error)return <div className="micro-feedback retry" role="alert"><strong>该互动内容暂时无法加载</strong><span>这段互动暂时无法显示，本步骤不会被跳过。</span><button type="button" onClick={()=>setAttempt((value)=>value+1)}>重试</button></div>;
  if(!descriptor)return <p className="micro-h5p-loading" role="status">正在验证互动内容…</p>;
  return <Suspense fallback={<p className="micro-h5p-loading">正在载入互动内容…</p>}><H5PPlayer descriptor={descriptor} onResult={(eventId,result)=>onResult(eventId,result,descriptor)}/></Suspense>;
}
