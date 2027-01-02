import { independentPlatformPractice, privateDraftKey, usePracticePreview } from "../classroom/practicePreviewContext";
import { practicePosition } from "../classroom/TaskRound";
import { projectCourseProgress } from "../path/courseLearnerProjection";
import {PracticeConfirmDialog} from "./PracticeConfirmDialog";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import {adviceKey,adviceOrigin,assignedPracticePlaces,platformNextPractice,practiceAddressPath,type PracticeAdvice} from "../path/platformNextPractice";
import {SubmittedCases} from "./SubmittedCases";
import {SelectedResults} from "./SelectedResults";
import {projectedDelivery,requiredCases} from "./resultContract";
import {courseEditionLabel,practiceOrigin,matchesOrigin} from "@/shared/learning/courseLocations";
import {pointAddresses} from "../classroom/coursePlacements";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {practiceStatus} from "@/shared/learning/assignmentCompletion";
import {practiceOutputText} from "@/shared/learning/practiceBoundary";
import {practiceLifecycle} from "@/shared/learning/practiceLifecycle";
import { sameWorkflowLaunch } from "@/shared/learning/workflowLaunch";
import { earlierPracticeDrafts, parsePracticeDraft, practiceDraftAddress } from "./practiceDraftStorage";
import {addCaseSelection,localPlatformCases,platformRunLists,reconcileCaseHistory,type CaseSelection} from "./platformCaseRun";
import {DefinitionWorkspace,PlatformCases} from "./PlatformCases";
import {practiceOperations} from "../learningPoints/outputContract";
import {openOutputWorkflow} from "../classroom/taskReview";
import { historicalPendingResult, savedPracticeFeedback } from "@/shared/learning/assignmentPresentation";
import {workflowCopyId} from "../learningPoints/outputSnapshot";
import {missingQuotedText} from "../classroom/outputPresentation";
import {AnswerReferenceAlerts,PracticeOutputs} from "../classroom/PracticeOutputs";
import {PracticeGapLinks} from "./PracticeGapLinks";
import {usePracticeInputs,type OutputContext} from "../classroom/usePracticeInputs";
import {classRequest, observeClasswork} from "../classroom/client";
import { courseMicroAsset, pendingLearnPath } from "../requiredMicro";
import { matchesPublishedEdition, type CourseRuntimeData } from "../runtime/courseRuntime";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { BrowserEvaluation } from "@/features/learning/BrowserEvaluation";
import { browserAI, browserFirstRelease, browserWorkflow } from "@/shared/browser/release";
import {
  AlertTriangle, ArrowLeft, ArrowRight, ChevronDown, Clock, FileText, GitBranch, PenLine,
  Link2, Lock, Plus, Search, Wrench, X
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { applicationServices, refreshLearnerState } from "@/app/services/applicationServices";
import { userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import type { MockSession } from "@/features/auth/types";
import { courseAssignmentEligibility } from "@/features/course/assignmentExperience";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import { workflowLaunchUrl } from "@/features/learning/progress/progressService";
import { cloudWorkflowDisabledMessage } from "@/features/workflow/repository/v2/WorkflowApiV2";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import type { WorkflowRunV2 } from "@/features/workflow/domain/v2/types";
import { FrozenRunResult, readableAnswer } from "@/features/workflow/editor/v2/RunOutput";
import { AnswerWorkPicker, CreateAnswerWork } from "./AnswerWorkPicker";
import { LinkedWorkDetails } from "./LinkedWorkDetails";
import type { WorkSelection } from "./linkedAnswer";
import { ApiRequestError } from "@/shared/api/apiClient";
import { assignmentReviewCriteria, type AssignmentAttemptHistoryItem, type AssignmentResponse, type AssignmentResult } from "@/shared/learning/assignmentAttempt";
import { satisfiesTeachingPrerequisite } from "@/shared/learning/teachingPrerequisites";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import { ObjectShell, ObjectShellSection } from "@/shared/ui/ObjectShell";
import { Button } from "@/shared/ui/Button";
import { Pill } from "@/shared/ui/Pill";
import { PanelActions } from "@/features/home/PanelActions";
import { Textarea, TextField } from "@/shared/ui/Field";
import {
  workFields, buildPracticeResponse, practiceCompatibility, practiceEvaluatorLabel, practiceOutcomeView,
  learnerPracticeBrief, practiceViewState, shouldStartPracticeOnInput, type PracticeDraft
} from "./practiceModel";
import { SubmissionAttachments } from "./SubmissionAttachments";
import "./practice.css";

const emptyDraft: PracticeDraft = { note: "", link: "", attachmentIds: [], attachmentNames: [] };
export type PracticeNextStep = { advice?:PracticeAdvice;title: string; minutes?: number; nodeId?: string; resourceKind: string; resourceId?: string; microPathId?: string };

export type PracticeObjectProps = {
  session: MockSession;
  courseId: string;
  assignmentId: string;
  revision?: string;
  /** Open one historical submission while keeping the same task panel. */
  attemptId?: string;
  resultId?: string;
  size: "panel" | "immersive";
  onClose?: () => void;
  onReturn?: () => void;
  returnLabel?: string;
  /** Conversation thread that should receive the submission / result. */
  assistantSessionId?: string;
  onSubmitted?: (attemptId: string) => void;
  /** First-segment / chapter completion is a template conversation event, never a model call. */
  onResultPassed?: (attemptId: string) => void;
  /** The Home panel keeps Micro in the conversation card instead of navigating to immersive. */
  onOpenNextStep?: (step:PracticeNextStep) => void;
  advice?:PracticeAdvice;
  onAddress?(location:PracticeAdvice):void;
};

function SubmissionSnapshot({result,attemptNumber,submittedOpen,evaluatorLabel,evaluatedLabel}:{
  result:Pick<AssignmentResult,"response">;attemptNumber:number;submittedOpen:boolean;evaluatorLabel:string;evaluatedLabel?:string;
}){
  const workflowSnapshot = result.response.kind==="workflow"?result.response.workflowSnapshot:undefined;
  const submittedText = result ? (result.response.kind === "answer" ? result.response.text : result.response.kind === "code" ? result.response.code ?? result.response.fileName ?? "文件提交" : result.response.kind === "workflow" ? workflowSnapshot ? `${workflowSnapshot.name} · v${workflowSnapshot.revision}` : "工作流运行" : result.response.kind) : "";
  const attachmentCount = result?.response.attachmentSourceIds?.length ?? 0;
  return <ObjectShellSection icon={<Lock size={15} />} title="提交快照" description={`第 ${attemptNumber} 次尝试 · 只读`} actions={<Pill tone="quiet">只读</Pill>}>
        <dl className="ef-practice-snapshot">
          <div><dt>响应类型</dt><dd>{result.response.kind === "answer" ? result.response.linkedWork ? "关联作品" : "文字提交" : result.response.kind === "code" ? (attachmentCount ? "文件 / 链接提交" : "文字 / 链接提交") : result.response.kind === "workflow" ? "工作流冻结版本" : result.response.kind}</dd></div>
          <div><dt>提交内容</dt><dd className={submittedOpen ? "ef-practice-full-text" : undefined}>{submittedText ? (submittedOpen ? submittedText : submittedText.slice(0, 240)) : attachmentCount ? "仅附件" : "无文字内容"}</dd></div>
          <SubmissionAttachments count={attachmentCount} />
          <div><dt>评估者</dt><dd>{evaluatorLabel} · {evaluatedLabel ?? "结果已保存"}</dd></div>
        </dl>
        {result.response.kind==="answer" && <LinkedWorkDetails work={result.response.linkedWork}/>}
        <SubmittedCases rows={workflowSnapshot?.caseResults}/>
        {workflowSnapshot?.resultPresentation ? <FrozenRunResult snapshot={workflowSnapshot}/> : null}
        {workflowSnapshot?.selectedResults ? <SelectedResults receipt={workflowSnapshot.selectedResults}/> : workflowSnapshot ? <details className="ef-practice-workflow-snapshot"><summary>{workflowSnapshot.delivery==="definition"?"查看冻结定义和子流程":"查看冻结定义和运行输出"}</summary><pre>{JSON.stringify({ output: workflowSnapshot.output, definition: workflowSnapshot.definition, references: workflowSnapshot.references }, null, 2)}</pre></details> : null}
      </ObjectShellSection>;
}

// A selected receipt must not fall back to a generic conversation while its
// identity is unverified. Leave the composer mounted so a retry keeps its draft.
function UnverifiedReceiptAssistant({session,loading=false}:{session:MockSession;loading?:boolean}) {
  const context=useMemo(()=>({
    workspace:"courses" as const,experienceMode:"learn" as const,
    userRole:session.role,capabilities:session.capabilities,
  }),[session]);
  return <EduFlowAssistant context={context} composerDisabled
    contextLabel={loading?"正在核对历史提交…":"无法核对提交，请重试或从记录中重新选择"}/>;
}

// A floating practice owns its address. The underlying page may be a
// different action, resubmission, workflow run or historical receipt.
function usePracticeParams(size: PracticeObjectProps["size"]) {
  const [page] = useSearchParams();
  return size === "immersive" ? page : new URLSearchParams();
}

export function PracticeObject(props:PracticeObjectProps){
  const params=usePracticeParams(props.size);
  const link=props.size==="immersive";
  const selected=props.attemptId??(link?params.get("attemptId"):undefined);
  const evaluation=props.resultId??(link?params.get("resultId")??undefined:undefined);
  const run=link?params.get("actionRunId")??undefined:undefined;
  const origin=coursePreviewEnabled && props.size==="immersive"?practiceOrigin(params):undefined;
  if(evaluation!=null && selected==null || link && selected!=null && (["attemptId","resultId","actionRunId"].some(key=>params.getAll(key).length>1) ||
    (params.has("attemptId") && params.get("attemptId")!==selected)))
    return <>{link && <UnverifiedReceiptAssistant session={props.session}/>}
      <p className="ef-practice-empty" role="alert">无法核对这项历史提交，请从记录中重新选择。</p></>;
  // Historical reads are independent of today's editable course, workflow
  // bindings, draft autosave, navigation and evaluation side effects.
  if(selected!=null) return <SelectedAttempt {...props}
    key={JSON.stringify([props.session.userId,props.courseId,props.assignmentId,selected,origin,run,evaluation])}
    attemptId={selected} resultId={evaluation} actionRunId={run}/>;
  if(props.revision!==undefined && !matchesPublishedEdition(applicationServices.courseRepository.getCourse(props.courseId),props.session.userId,[props.revision]))
    return <section className="ef-practice-disabled"><p role="alert">无法核对原任务版本，请重新打开课程。</p>
      <Button size="32" variant="secondary" onClick={props.onReturn??props.onClose}>返回重新选择</Button>
    </section>;
  if(params.has("actionRunId") && (origin || props.advice || params.getAll("actionRunId").length!==1 || !params.get("actionRunId")?.trim()))
    return <p className="ef-practice-empty" role="alert">行动执行记录不可用，请从原路线重新选择。</p>;
  if(origin && !params.has("recommended") && !["point","chapter","lesson","position"].some(key=>params.has(key))){
    const runtime=applicationServices.courseRepository.getCourse(props.courseId);
    if(!matchesPublishedEdition(runtime,props.session.userId,params.getAll("edition")) || !runtime?.assignments.some(task=>task.id===props.assignmentId))
      return <main className="ef-practice-page"><section className="ef-practice-disabled">
        <p role="alert">这份课程中的任务已不可访问，请重新查找。</p>
        <Button size="32" variant="secondary" onClick={props.onReturn??props.onClose}>返回重新选择</Button>
      </section></main>;
    return <CurrentPractice {...props} revision={origin.edition}/>;
  }
  const address=coursePreviewEnabled && props.size==="panel"?props.advice:
    coursePreviewEnabled && params.has("recommended")?{
      edition:params.getAll("recommended").length===1 && params.get("recommended")==="1"?origin?.edition??"":"",
      point:origin?.point??"",chapterId:params.has("chapter")?origin?.chapter:undefined,lessonId:origin?.lesson,positionId:origin?.position}:undefined;
  return <PracticeVisit {...props} address={address} original={origin}
    key={JSON.stringify([props.session.userId,props.courseId,props.assignmentId,params.get("actionRunId")])}/>;
}

/** Resolve the requested course revision and placement before mounting autosave. */
function PracticeVisit({address,original,...props}:PracticeObjectProps & {
  address?:PracticeAdvice;original?:ReturnType<typeof practiceOrigin>;
}){
  const [,setParams]=useSearchParams();
  const location=useLocation();
  const {session,courseId,assignmentId,size}=props;
  const runtime=applicationServices.courseRepository.getCourse(courseId);
  const scope=JSON.stringify([session.userId,courseId,assignmentId,runtime?.revision,adviceKey(address)]);
  const [resolved,setResolved]=useState<{scope:string;plan?:import("@/shared/learning/navigation").NavigationPlan}>();
  const plan=resolved?.scope===scope?resolved.plan:undefined;
  const recommended=!!address && !address.direct && !!address.edition && !!address.point &&
    address.edition===runtime?.revision;
  useEffect(()=>{
    if(!recommended)return;
    let live=true;
    void applicationServices.learnerStateService.inspectNavigation(courseId).then(
      plan=>{if(live)setResolved({scope,plan});},()=>{if(live)setResolved({scope});});
    return ()=>{live=false;};
  },[recommended,scope,courseId]);
  const close=props.onReturn??props.onClose;
  const classes=size==="immersive"?"ef-practice-page":"ef-practice-empty";
  if(recommended && resolved?.scope!==scope)
    return <div className={classes} role="status">正在核对课程版本和建议任务…</div>;
  const target=address && plan && runtime && plan.nextAction.resourceId===assignmentId?
    platformNextPractice(runtime,plan,address):undefined;
  const direct=address?.direct ? adviceOrigin(address):original;
  const valid=direct && runtime && runtime.revision===direct.edition &&
    assignedPracticePlaces(runtime,assignmentId,direct.point,address?"advice":"explicit").some(p=>matchesOrigin(p,direct));
  if(address && !address.direct ? !target : direct && !valid)
    return <div className={classes}><section className="ef-practice-disabled">
      <p role="alert">{!address || address.direct?"无法在指定版本和位置打开这项实践。":
        !address.edition?"暂时无法核对课程版本，请从课程手动选择任务。":
        "这条学习建议已失效或暂时不可用，请回到课程核对当前任务。"}</p>
      <Button size="32" variant="secondary" onClick={close}>{address?"返回重新选择":"返回"}</Button>
    </section></div>;
  function select(next:PracticeAdvice){
    if(size==="panel"){props.onAddress?.(next);return;}
    const query=practiceAddressPath(courseId,assignmentId,next).split("?")[1];
    setParams(query,{replace:true,state:location.state});
  }
  if(target && target.links.length>1)return <div className={classes}>
    <section className="ef-practice-disabled">
      <strong>选择「{target.title}」的学习位置</strong>
      {target.links.map(link=><Button key={link.path} size="32" variant="secondary" onClick={()=>select(link.origin)}>
        {link.label}</Button>)}
      <Button size="32" variant="secondary" onClick={close}>返回</Button>
    </section>
  </div>;
  const selected=target?.links[0].origin;
  const position=selected?adviceOrigin(selected):direct;
  return <CurrentPractice {...props} issuedPosition={position}/>;
}

type ReceiptNotice = { ok?:boolean; attemptId?:string; evaluationPending?:boolean; card?:{courseId?:string;assignmentId?:string} };
type ReceiptObserver = {
  courseId:string; assignmentId:string; actionRunId?:string; attemptId?:string;
  currentAttempt?:string; paused?:boolean; resume?:boolean;
};

// Both surfaces are keyed by account, task and exact route address. A newer
// check, a local operation or leaving that scope invalidates the prior GET.
function useReceiptReads(scope:ReceiptObserver, read:(signal:AbortSignal, notice?:ReceiptNotice)=>void) {
  const request=useRef<AbortController|null>(null);
  const [retry, setRetry]=useState(0);
  const refresh=useEffectEvent((source:"initial"|"resume"|"write",notice?:ReceiptNotice)=>{
    if (scope.paused || (source==="resume" && scope.resume===false)) return;
    if (source==="write") {
      if (!notice?.attemptId || notice.ok===false) return;
      const card=notice.card;
      if (card && (card.courseId!==scope.courseId || card.assignmentId!==scope.assignmentId)) return;
      if (scope.attemptId ? notice.attemptId!==scope.attemptId
        : (!card || scope.actionRunId) && notice.attemptId!==scope.currentAttempt) return;
    }
    request.current?.abort();
    request.current=new AbortController();
    read(request.current.signal,notice);
  });
  useLayoutEffect(()=>{
    if (scope.paused) request.current?.abort();
    return ()=>request.current?.abort();
  },[scope.paused]);
  useEffect(()=>{
    const onWrite=(event:Event)=>refresh("write",(event as CustomEvent<ReceiptNotice>).detail);
    const stop=observeClasswork(()=>refresh("resume"));
    window.addEventListener("eduflow:write-result",onWrite);
    refresh("initial");
    return ()=>{request.current?.abort();stop();window.removeEventListener("eduflow:write-result",onWrite);};
  },[retry]);
  return ()=>setRetry(value=>value+1);
}

function receiptUnavailable(error:unknown) {
  return error instanceof ApiRequestError && [401,403,404].includes(error.status);
}

function SelectedAttempt({session,courseId,assignmentId,attemptId,actionRunId,resultId,size,onClose,onReturn,returnLabel}:
    PracticeObjectProps & {attemptId:string;actionRunId?:string;resultId?:string}) {
  const service=applicationServices.learnerStateService;
  const params=usePracticeParams(size);
  const [data,setData]=useState<Awaited<ReturnType<typeof service.getAssignmentResult>>|null>();
  const [readFailed,setReadFailed]=useState(false);
  const retry=useReceiptReads({courseId,assignmentId,actionRunId,attemptId}, (signal)=>{
    if(!attemptId || actionRunId==="" || resultId===""){setData(null);return}
    const origin=coursePreviewEnabled && size==="immersive"?practiceOrigin(params):undefined;
    void service.getAssignmentResult(courseId,assignmentId,actionRunId,attemptId,resultId,origin,signal)
      .then(value=>{if(!signal.aborted){setData(value);setReadFailed(false);}})
      .catch(error=>{if(!signal.aborted){setData(null);setReadFailed(!receiptUnavailable(error));}});
  });
  const result=data?.result?.attemptId===attemptId?data.result:undefined;
  const snapshot=data?.snapshot?.attemptId===attemptId && (!actionRunId || data.snapshot.actionRunId===actionRunId)
    && (!data.result || result) && (!resultId || result?.resultId===resultId) ? data.snapshot : undefined;
  const location=snapshot?.location;
  const original=snapshot?.original;
  // Withdrawal revokes evaluation access. Keep the verified identity so
  // assistant tools cannot substitute another attempt on the same task.
  const selectedContext=useMemo(()=>snapshot && (snapshot.withdrawnAt || (snapshot.original && result)) ? {
    workspace:"courses" as const,experienceMode:"learn" as const,presentation:"practice",
    courseId,assignmentId,attemptId:snapshot.attemptId,resultId:result?.resultId,actionRunId:snapshot.actionRunId,
    userRole:session.role,capabilities:session.capabilities,
  } : undefined,[snapshot,result,session,courseId,assignmentId]);
  const criteria=assignmentReviewCriteria(result?.feedback);
  const pending=result?.outcome!=="pending" ? undefined : result.historicalResult ? historicalPendingResult : practiceOutcomeView({
    outcome:result.outcome, feedbackCode:result.feedback?.code,
    evaluator:result.evaluatorKind ?? result.feedback?.evaluatorKind ?? result.feedback?.evaluator,
    evaluationStatus:result.evaluation?.status,
  });
  const feedbackMessage=pending && (result?.historicalResult || result?.feedback?.code==="ai_evaluation_pending")
    ? snapshot?.withdrawnAt ? "这份提交已撤回。" : pending.detail
    : savedPracticeFeedback(result?.feedback?.message, result?.feedback?.code, result?.outcome) ?? pending?.detail;
  const body=readFailed?<div className="ef-practice-empty" role="alert">暂时无法读取这份提交，请检查网络后重试。
      <Button size="32" variant="secondary" onClick={retry}>重试</Button></div>:
    data===undefined?<PracticeSkeleton/>:!snapshot?<p className="ef-practice-empty" role="alert">找不到这份提交或已无查看权限。</p>:
    <div className="ef-practice-result">
      <p>{new Date(snapshot.submittedAt).toLocaleString("zh-CN")} · {snapshot.withdrawnAt?"已撤回":result?.outcome==="passed"?"已通过":result?.outcome==="failed"?"需修改":pending?.label??"待评价"}</p>
      {original && <ObjectShellSection title="提交时的任务要求" icon={<FileText size={15}/>}>
        {original.limitation && <p role="status">{original.limitation}</p>}
        {original.description && <p>{original.description}</p>}
        {!!original.requirements?.length && <ul>{original.requirements.map((item,index)=><li key={index}>{item}</li>)}</ul>}
        {original.expectedOutput && <p>预期成果为{original.expectedOutput}</p>}
        {!!original.criteria?.length && <><h4>评价标准</h4><ol>{original.criteria.map((item,index)=><li key={index}>{item}</li>)}</ol></>}
      </ObjectShellSection>}
      <SubmissionSnapshot result={snapshot} attemptNumber={snapshot.attemptNumber} submittedOpen
        evaluatorLabel={pending?.tone==="handed_off" ? "教师" : result?practiceEvaluatorLabel(result.feedback, result.evaluatorKind):"待评价"}
        evaluatedLabel={snapshot.withdrawnAt?"已撤回":pending?.label??(result?.evaluatedAt?new Date(result.evaluatedAt).toLocaleString("zh-CN"):undefined)}/>
      {result?.attachments?.map(file=><p key={file.id}>{file.title}</p>)}
      {result && <ObjectShellSection title="反馈" icon={<FileText size={15}/>}>
        <p>{feedbackMessage}</p>
        {criteria.map(c=><article key={c.index}><b>{c.passed?"通过":"需修改"} · {c.criterion}</b>
          <p>{c.reason}</p>{c.quote && <blockquote>{c.quote}</blockquote>}</article>)}
      </ObjectShellSection>}
    </div>;
  const shell=<ObjectShell size={size} className="ef-practice-shell" title={location?.title||"历史提交"}
    context={[location?.courseTitle,courseEditionLabel(location?.revision),location?.chapterNumber && "第 "+location.chapterNumber+" 章",location?.positions?.[0]?.lessonTitle].filter(Boolean).join(" · ")}
    kicker={snapshot?.actionRunId?"行动提交 · 只读":"历史提交 · 只读"} tools={<Button size="32" variant="secondary" onClick={onReturn??onClose}>{returnLabel??"返回"}</Button>}
    stage={size==="immersive"?body:undefined}>{size==="panel"?body:null}</ObjectShell>;
  return size==="immersive"?<main className="ef-practice-page">
    {selectedContext ? <EduFlowAssistant contextLabel="历史提交" context={selectedContext}/>
      : <UnverifiedReceiptAssistant session={session} loading={data===undefined}/>}
    {shell}
  </main>:shell;
}

type CurrentPracticeProps = PracticeObjectProps & {issuedPosition?:ReturnType<typeof practiceOrigin>};

const PracticePreview = lazy(() => import("../classroom/PracticePreview"));
function CurrentPractice(props: CurrentPracticeProps) {
  const params = usePracticeParams(props.size);
  const runtime = applicationServices.courseRepository.getCourse(props.courseId);
  const identity = JSON.stringify([props.session.userId, props.courseId, props.assignmentId,
    runtime?.revision, params.get("actionRunId"), params.get("repeatAttemptId")]);
  const preview=usePracticePreview();
  if (preview && runtime?.revision && runtime.assignments.some(a=>a.id===props.assignmentId)) {
    const {courseId,session,assignmentId,issuedPosition}=props;
    const owner=session.userId;
    const graph=applicationServices.knowledgeRepository.getVisibleGraph(userKnowledgeAccess(owner));
    const progress=projectCourseProgress({runtime, graph,
      records:applicationServices.userKnowledgeRepository.getUserKnowledge(owner),
      courseState:applicationServices.learningProgressRepository.getCourseState(owner,courseId),
      microFor:id=>courseMicroAsset(applicationServices.microLearningRepository,courseId,id)});
    const row=progress.assignments.find(a=>a.assignmentId===assignmentId);
    const practice=independentPlatformPractice(preview,owner,courseId,runtime.revision,assignmentId,row?.status);
    if (practice && row) {
      const places=row.nodeIds.flatMap(pointId=>assignedPracticePlaces(runtime,assignmentId,pointId,"explicit"))
        .filter(place=>!issuedPosition || matchesOrigin(place,issuedPosition));
      const position=places.map(place=>practicePosition(place,graph.nodes.find(node=>node.id===place.pointId)?.title));
      const blocked=!places.length || params.has("actionRunId") || params.has("repeatAttemptId")
        ? "此练习位置已变化，请返回课程重新选择。" : row.eligibility.canStart ? undefined : row.eligibility.reason || "请先完成前置要求。";
      return <Suspense fallback={<p role="status">正在打开练习…</p>}>
        <PracticePreview key={identity} draftKey={blocked ? undefined : privateDraftKey(owner,courseId,runtime.revision,assignmentId)}
          practice={practice} position={position} blocked={blocked} panel={props.size==="panel"}
          close={()=> (props.onReturn ?? props.onClose)?.()} />
      </Suspense>;
    }
  }
  return <PracticeEditor key={identity} {...props} runtime={runtime}/>;
}

// Only class deliveries mount StudentTask and its formal submission controls.
// This editor covers self-study, including old direct and conversation links.
function PracticeEditor({runtime,session,courseId,assignmentId,revision:requestedRevision,size,onClose,onReturn,returnLabel,issuedPosition}: CurrentPracticeProps & {runtime:CourseRuntimeData|null}) {
  const navigate = useNavigate();
  const searchParams = usePracticeParams(size);
  const actionRunId = searchParams.get("actionRunId") || undefined;
  const requestedWorkflowRunId = searchParams.get("workflowRun") ?? "";
  const assistantContext=useMemo(()=>({
    workspace:"courses" as const,experienceMode:"learn" as const,presentation:"practice",
    courseId,assignmentId,revision:runtime?.revision,actionRunId,
    userRole:session.role,capabilities:session.capabilities,
  }),[courseId,assignmentId,runtime?.revision,actionRunId,session.role,session.capabilities]);
  const displayed = useMemo(() => ({courseRevision:runtime?.revision, expectedUserId:session.userId}),
    [runtime?.revision,session.userId]);
  const liveEditor = useRef(true);
  useLayoutEffect(() => {
    liveEditor.current = true;
    return () => { liveEditor.current = false; };
  }, []);
  const assignment = runtime?.assignments.find((item) => item.id === assignmentId);
  const compatibility = practiceCompatibility(assignment);
  const workflowTemplateId = compatibility === "workflow" ? assignment?.workflowTemplateId : undefined;
  const selectedResults=compatibility==="workflow" && projectedDelivery(assignment?.classPractice?.submissionMode);
  const definitionOnly=compatibility==="workflow" && assignment?.classPractice?.submissionMode==="definition";
  const versionedRuns = coursePreviewEnabled && browserWorkflow && !browserFirstRelease;
  const courseRevision = versionedRuns ? runtime?.revision : undefined;
  const isInstruction = assignment?.mode === "instruction";
  const canLinkWork = coursePreviewEnabled && !browserFirstRelease && isInstruction && compatibility==="unified";
  const [draft, setDraft] = useState<PracticeDraft>(emptyDraft);
  const [revision, setRevision] = useState(0);
  const [attemptHistory, setAttemptHistory] = useState<AssignmentAttemptHistoryItem[]>([]);
  type OwnedHistory=Awaited<ReturnType<typeof applicationServices.learnerStateService.getAssignmentResult>>;
  const [actionExecution,setActionExecution]=useState<OwnedHistory["action"]>();
  const [resultLoaded, setResultLoaded] = useState(false);
  const [readError,setReadError]=useState<"unavailable"|"retry">();
  const [failure, setError] = useState("");
  const [conflict, setConflict] = useState<ApiRequestError>();
  const error = conflict?.code==="practice_upgrade_pending" ? "实践服务正在升级，请稍后重新打开任务。输入内容仍会保留。" : conflict?.message ?? failure;
  const recordConflict = useCallback((reason:unknown) => {
    if (reason instanceof ApiRequestError && ["practice_terms_changed","practice_account_changed","practice_upgrade_pending","action_transition_rejected"].includes(reason.code??"")) {
      setConflict(reason);
      return true;
    }
    return false;
  }, []);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [workPicker, setWorkPicker] = useState(false);
  const linkedWork=draft.linkedWork;
  const [loadedDraftKey, setLoadedDraftKey] = useState("");
  const [savedAt, setSavedAt] = useState(() => new Date());
  const [createOpen, setCreateOpen] = useState(false);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunV2[]>([]);
  const [selectedWorkflowRunId, setSelectedWorkflowRunId] = useState(requestedWorkflowRunId);
  const [workflowRunList, setWorkflowRunList] = useState<"loading" | "ready" | "failed">("loading");
  const [workflowRunRefresh, setWorkflowRunRefresh] = useState(0);
  const startPromiseRef = useRef<Promise<void> | null>(null);
  const { key: draftKey, prefix, legacy } = practiceDraftAddress({
    account: session.userId, course: courseId, task: assignmentId, revision: runtime?.revision,
    action: actionRunId, versioned: coursePreviewEnabled && !browserFirstRelease,
  });
  const [earlier, setEarlier] = useState<ReturnType<typeof earlierPracticeDrafts>>([]);
  const [storageError, setStorageError] = useState("");
  const [restoredDraft, setRestoredDraft] = useState<PracticeDraft>(emptyDraft);
  useEffect(() => {
    if (browserFirstRelease && navigator.onLine) void refreshLearnerState(session.userId).catch(() => undefined);
  }, [session.userId, courseId, assignmentId]);
  useEffect(() => applicationServices.learningProgressRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => applicationServices.userKnowledgeRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => {
    if (definitionOnly || !workflowTemplateId || (versionedRuns && !courseRevision)) return;
    let live = true;
    setWorkflowRunList("loading");
    setWorkflowRuns([]);
    setSelectedWorkflowRunId(requestedWorkflowRunId);
    void workflowApiV2.history(workflowTemplateId).then(({ items }) => {
      if (!live) return;
      const available = items.filter(run => run.status === "success" && run.mode === "live" && run.workflowId === workflowTemplateId
        && sameWorkflowLaunch(run.launchContext, { courseId, assignmentId, workflowTemplateId, courseRevision,
          actionRunId: versionedRuns ? actionRunId : undefined }));
      setWorkflowRuns(available);
      if (!requestedWorkflowRunId) setSelectedWorkflowRunId(available[0]?.runId ?? "");
      setWorkflowRunList("ready");
    }).catch(() => { if (live) setWorkflowRunList("failed"); });
    return () => { live = false; };
  }, [definitionOnly, workflowTemplateId, courseId, assignmentId, requestedWorkflowRunId, workflowRunRefresh, courseRevision, versionedRuns, actionRunId]);

  // Only read earlier attempts. A receipt is never a reason to reopen grading.
  const retryReceipt=useReceiptReads({courseId,assignmentId,actionRunId},signal=>{
    void applicationServices.learnerStateService.getAssignmentResult(courseId,assignmentId,actionRunId,
      undefined,undefined,undefined,signal).then(data=>{
      if(signal.aborted)return;
      setReadError(undefined);
      setAttemptHistory(data.history??[]);
      setActionExecution(data.action);
    }).catch(reason=>{
      if(signal.aborted)return;
      setAttemptHistory([]);
      setActionExecution(undefined);
      setReadError(receiptUnavailable(reason)?"unavailable":"retry");
    }).finally(()=>{if(!signal.aborted)setResultLoaded(true);});
  });
  useEffect(() => {
    let active = true;
    setStorageError("");
    setEarlier([]);
    setDraft(emptyDraft);
    setRestoredDraft(emptyDraft);
    const restore = async () => {
      try {
        const saved = browserFirstRelease ? await readAccountData<PracticeDraft>(session.userId, draftKey) : undefined;
        if (!active) return;
        const raw = saved ?? JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
        const value = parsePracticeDraft(raw);
        if (value) {
          setRestoredDraft(value);
          setDraft(value);
        } else if (raw !== null) {
          setStorageError("当前草稿无法读取，原记录已保留。");
        }
        if (prefix) setEarlier(earlierPracticeDrafts(sessionStorage, prefix, draftKey, legacy));
      } catch { if (active) setStorageError("本机草稿暂时无法读取。"); }
      finally { if (active) setLoadedDraftKey(draftKey); }
    };
    void restore();
    return () => { active = false; };
  }, [draftKey, prefix, legacy, session.userId]);

  useEffect(() => {
    if (!resultLoaded || loadedDraftKey !== draftKey || draft === restoredDraft) return;
    let active = true;
    function saved() {
      if (!active) return;
      setSavedAt(new Date());
      setStorageError("");
    }
    function failed() {
      if (active) setStorageError("本机未能保存草稿，请在离开前保留内容。");
    }
    if (browserFirstRelease) {
      const timer = setTimeout(() => {
        void updateAccountData<PracticeDraft>(session.userId, draftKey, () => draft).then(saved).catch(failed);
      }, 300);
      return () => { active = false; clearTimeout(timer); };
    }
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft));
      saved();
    } catch { failed(); }
  }, [draft, draftKey, loadedDraftKey, resultLoaded, restoredDraft, session.userId]);

  useEffect(()=>{
    if(size!=="immersive" && !workPicker)return;
    function onKeyDown(event:KeyboardEvent){
      if(!shouldHandleShellEscape(event))return;
      event.preventDefault();
      if(workPicker)setWorkPicker(false);
      else if(onReturn)onReturn();
      else navigate("/courses/"+encodeURIComponent(courseId));
    }
    window.addEventListener("keydown",onKeyDown);
    return ()=>window.removeEventListener("keydown",onKeyDown);
  },[courseId,navigate,onReturn,size,workPicker]);

  const knowledge = useMemo(() => applicationServices.userKnowledgeRepository.getUserKnowledge(session.userId), [revision, session.userId]);
  const courseState = applicationServices.learningProgressRepository.getCourseState(session.userId, courseId);
  const coverages = runtime?.assignmentCoverages.filter((item) => item.assignmentId === assignmentId) ?? [];
  const visibleGraph = useMemo(() => applicationServices.knowledgeRepository.getVisibleGraph(userKnowledgeAccess(session.userId)), [revision, session.userId]);
  const pendingPaths=new Map<string,string>();
  if(coursePreviewEnabled && assignment){
    const ids=assignment.pointPlacement?[assignment.pointPlacement.nodeId]:coverages.map(c=>c.nodeId);
    for(const id of ids){
      const path=pendingLearnPath(applicationServices.microLearningRepository,courseId,id);
      if(path)pendingPaths.set(id,path.id);
    }
  }
  const courseEligibility = !actionRunId && runtime && assignment ? courseAssignmentEligibility(runtime, assignment.id, knowledge, courseState,visibleGraph,pendingPaths.size>0,
    new Map(runtime.curriculumCoverages.flatMap(({nodeId})=>{
      const asset=courseMicroAsset(applicationServices.microLearningRepository,courseId,nodeId);
      return asset ? [[nodeId,asset] as const] : [];
    }))) : null;
  const eligibility=actionRunId?actionExecution?.eligibility:courseEligibility;
  const nodeTitle = useMemo(() => new Map(visibleGraph.nodes.map((node) => [node.id, node.title])), [visibleGraph]);
  const nodeMastery = useMemo(() => new Map(visibleGraph.nodes.map((node) => [node.id, node.masteryCriteria])), [visibleGraph]);
  const uncoveredKnowledgeIds = useMemo(() => {
    const statusByNode = new Map(knowledge.map((record) => [record.nodeId, record.status]));
    return [...new Set(coverages.map((coverage) => coverage.nodeId))].filter((nodeId) => !satisfiesTeachingPrerequisite(statusByNode.get(nodeId)));
  }, [coverages, knowledge]);
  const missingKnowledgeIds = [...new Set([...pendingPaths.keys(),...uncoveredKnowledgeIds])];
  const missingAssignments = runtime?.assignmentDependencies
    .filter(edge => edge.targetAssignmentId === assignmentId && edge.strength === "hard" && practiceStatus(courseState.assignmentStates[edge.sourceAssignmentId],runtime.revision,
      runtime.assignments.find(task=>task.id===edge.sourceAssignmentId)?.completionCriterion) !== "accepted")
    .flatMap(edge => runtime.assignments.filter(item => item.id === edge.sourceAssignmentId)) ?? [];
  const practiceState=courseState.assignmentStates[assignmentId];
  const assignmentStatus=actionRunId ? actionExecution?.status : practiceStatus(practiceState,runtime?.revision,assignment?.completionCriterion);
  const blocked = !eligibility || !eligibility.canStart && !eligibility.viewOnly;
  const viewState = practiceViewState({ compatibility, hasResult:false, confirming:false });
  const [choices,chooseRuns]=useState<CaseSelection[]>([]);
  const contract=coursePreviewEnabled && !browserFirstRelease && !actionRunId && !blocked ? assignment?.outputContract : undefined;
  const scopeKey=JSON.stringify([draftKey,runtime?.revision,contract,assignment?.classPractice]);
  const [opened,setOpened]=useState<{key:string;scope:OutputContext}>();
  const outputScope=contract && opened?.key===scopeKey ? opened.scope : undefined;
  const linked=usePracticeInputs(session.userId,outputScope);
  const source=Object.values(linked.selected).find(s=>s.body.type==="workflow");
  const activeWork=outputScope && source ? workflowCopyId(outputScope.id,source.version.id) : workflowTemplateId;
  const hasOutputs=!!(contract?.outputs.length || contract?.references.length);
  const scopedCases=versionedRuns && !actionRunId && !blocked && compatibility==="workflow" && !!workflowTemplateId && !!assignment?.classPractice?.cases.length;
  const localCases=useMemo(()=>(definitionOnly || (scopedCases && !hasOutputs)) && assignment && courseRevision
    ? localPlatformCases(assignment,courseRevision) : undefined,[definitionOnly,scopedCases,hasOutputs,assignment,courseRevision]);
  const caseScope=hasOutputs ? linked.effective : localCases;
  const caseRelease=caseScope?.releaseId;
  const syncHistory=useCallback((history:CaseSelection["run"][])=>{
    if(activeWork && caseRelease) chooseRuns(prev=>reconcileCaseHistory(prev,scopeKey,activeWork,caseRelease,history));
  },[scopeKey,activeWork,caseRelease]);
  const {current:matches,outputs:outputRuns}=platformRunLists(choices,scopeKey,activeWork,caseScope?.releaseId,linked.inputs);
  const submittedMatches=selectedResults && caseScope
    ? matches.filter(item=>requiredCases(caseScope.task).some(c=>c.id===item.row.caseId)) : matches;
  const matchingRun=submittedMatches[submittedMatches.length-1];
  const rows=submittedMatches.map(item=>item.row);
  const workflowRun = definitionOnly ? undefined : scopedCases ? matchingRun?.run : workflowRuns.find(run => run.runId === selectedWorkflowRunId);
  const response: AssignmentResponse | null = compatibility === "workflow"
    ? workflowRun ? { kind: "workflow", runId: workflowRun.runId } : null
    : buildPracticeResponse(compatibility, draft);
  const [opening,setOpening]=useState(false);
  const [confirmOutputStart,setConfirmOutputStart]=useState<string>();
  const loadingOutput=useRef(false);
  const needsStart=(practiceState?.unverifiedStart || !["started","in-progress","needs_revision"].includes(assignmentStatus??"")) && shouldStartPracticeOnInput({
    status:assignmentStatus,canStart:!!eligibility?.canStart,alreadyRequested:false,
  });
  const operations=practiceOperations(eligibility,contract?.references??[],assignment?.classPractice?.submissionMode,linked.selected);
  const outputText=assignment ? practiceOutputText(assignment,response) : undefined;
  const invalidQuotes=compatibility==="workflow" ? [] : missingQuotedText(linked.submission.selected,outputText);

  if(readError) return <div className="ef-practice-empty" role="alert">
    {readError==="unavailable"?"找不到这项实践任务或已无查看权限。":"暂时无法核对练习权限，请检查网络后重试。"}
    <Button size="32" variant="secondary" onClick={retryReceipt}>重新读取</Button>
    {onClose && <Button size="32" variant="secondary" onClick={onClose}>关闭</Button>}
  </div>;
  if (!runtime || !assignment) {
    return <ObjectShell size={size === "immersive" ? "immersive" : "panel"} title="实践任务不存在" kicker="实践任务" context="页面数据" stage={<p className="ef-practice-empty">当前课程或实践任务不存在。</p>}><p className="ef-practice-empty">当前课程或实践任务不存在。</p></ObjectShell>;
  }

  const courseTitle = runtime.course.title;
  const brief=learnerPracticeBrief(assignment,
    coverages.map((coverage) => ({ id: coverage.nodeId, masteryCriteria: nodeMastery.get(coverage.nodeId) ?? [] }))
  );
  const {expectedOutput:learnerExpectedOutput,criteria:displayAcceptanceCriteria}=brief;
  const positionIds=assignment.pointPlacement?[assignment.pointPlacement.nodeId]:coverages.map(c=>c.nodeId);
  const requestedPosition=issuedPosition;
  const positions=pointAddresses(runtime).filter(place=>positionIds.includes(place.id) && (!requestedPosition ||
    (requestedPosition.edition===runtime.revision && matchesOrigin({...place,pointId:place.id},requestedPosition))));
  const chapterIds=new Set(positions.map(place=>place.chapterId));
  const chapter=chapterIds.size===1?runtime.chapters.find(ch=>chapterIds.has(ch.id)):undefined;
  const linkedVersionLabel = draft.linkedWorkVersion;

  function ensurePracticeStarted(): Promise<void> {
    if (conflict) return Promise.reject(conflict);
    if (startPromiseRef.current) return startPromiseRef.current;
    if (!shouldStartPracticeOnInput({ status: assignmentStatus, canStart: Boolean(eligibility?.canStart), alreadyRequested: false })) return Promise.resolve();
    const request = applicationServices.learnerStateService
      .startAssignment(courseId, assignmentId, actionRunId, true, undefined, {
        ...displayed, activeRouteVersionId: actionExecution?.activeRouteVersionId,
      })
      .then(({status}) => {
        if (!liveEditor.current) return;
        if (!actionRunId || status !== "started") return refreshLearnerState(session.userId);
        // Ordinary progress has no Run status. Apply the confirmed start only
        // to the exact execution read by this editor, never over a newer receipt.
        setActionExecution(current => current === actionExecution && current?.status === "not_started"
          ? { ...current, status } : current);
        return refreshLearnerState(session.userId).catch(() => {
          if (liveEditor.current) setError("行动已开始，暂时无法刷新学习进度。请稍后刷新页面。");
        });
      })
      .catch(error => { if (!recordConflict(error)) startPromiseRef.current = null; throw error; });
    startPromiseRef.current = request;
    return request;
  }

  function beginPracticeOnInput() {
    if (!browserFirstRelease || actionRunId || practiceState?.unverifiedStart) void ensurePracticeStarted().catch(reason=>{
      if (!recordConflict(reason)) setError("启动练习失败，请重试。");
    });
  }

  function pickWork(item?: WorkSelection) {
    beginPracticeOnInput();
    setWorkPicker(false);
    setCreateOpen(false);
    setDraft(current=>({...current,...workFields(item)}));
  }

  const savedLabel = savedAt.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });


  const placement=assignment.pointPlacement;
  const pointTitle=placement ? nodeTitle.get(placement.nodeId) : undefined;
  const eligibilityReason=placement && !pointTitle && runtime.course.lifecycle==="published"
    ? "任务关联的学习点不可用，请联系教师修复。"
    : eligibility?.reason;
  // A blocked legacy link can still show the brief and previous attempts.
  // Optionality, ownership and lack of a class are not submission permissions.
  const prerequisitesOnly = blocked;
  const requirements = <div className="ef-practice-requirements">
    <ObjectShellSection icon={<FileText size={15} />} title="要求" description={placement ? "独立实践" : `${coverages.length} 个关联学习点`}>
      <p className="ef-practice-goal">{brief.description}</p>
      {brief.requirements.length ? <details className="ef-practice-req-more"><summary>任务要求 · {brief.requirements.length} 条</summary><ul>{brief.requirements.map((item) => <li key={item}>{item}</li>)}</ul></details> : null}
      <div className="ef-practice-score-line"><span>自查标准 {displayAcceptanceCriteria.length || 1} 项</span>{learnerExpectedOutput ? <><span aria-hidden="true">·</span><span>预期输出 {learnerExpectedOutput}</span></> : null}</div>
    </ObjectShellSection>
    <details className="ef-practice-details" open={detailsOpen} onToggle={(event) => setDetailsOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary><ChevronDown size={14} aria-hidden="true" />详情</summary>
      {chapter ? <p>课程章节：{chapter.title}</p> : null}
      <dl className="ef-practice-facts">
        {learnerExpectedOutput ? <div><dt>预期输出</dt><dd>{learnerExpectedOutput}</dd></div> : null}
        <div><dt>自查标准</dt><dd>{displayAcceptanceCriteria.join("；") || "请对照任务要求检查"}</dd></div>
        <div><dt>{placement ? "所在学习点" : "关联学习点"}</dt><dd>{placement ? pointTitle ?? "不可用" : coverages.map((coverage) => nodeTitle.get(coverage.nodeId) ?? coverage.nodeId).join("、") || "无"}</dd></div>
      </dl>
    </details>
  </div>;

  const workPickerOverlay = <AnswerWorkPicker key={draftKey} title={assignment.title}
    close={()=>setWorkPicker(false)} choose={pickWork}/>;

  const eligibilityNotice = blocked && eligibility ? <section className="ef-practice-eligibility" role="status" aria-label="实践任务开始条件">
    <AlertTriangle size={18} aria-hidden="true" />
    <div className="ef-practice-eligibility-copy">
      <strong>还不能开始这次实践任务</strong>
      <p>{eligibilityReason}</p>
      {missingAssignments.length > 0 && <div className="ef-practice-eligibility-actions">{missingAssignments.map(item =>
        <button key={item.id} type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => navigate(practiceDestination({kind:"platform",courseId,assignmentId:item.id,revision:coursePreviewEnabled?runtime.revision:undefined}))}>查看前置任务「{item.title}」<ArrowRight size={14} aria-hidden="true" /></button>
      )}</div>}
      {coursePreviewEnabled && courseEligibility?.missingPoints?.length ?
        <PracticeGapLinks points={courseEligibility.missingPoints} scope={{courseId,edition:runtime.revision}}/> :
        missingKnowledgeIds.length ? <div className="ef-practice-eligibility-actions">{missingKnowledgeIds.map((nodeId) => <button key={nodeId} type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => learnMissingKnowledge(nodeId)}>{applicationServices.microLearningRepository.getPath(nodeId, {courseId, mode:"learn"}) ? "去学习" : "查看课程学习点"}「{nodeTitle.get(nodeId) ?? nodeId}」<ArrowRight size={14} aria-hidden="true" /></button>)}</div> : null}
    </div>
  </section> : null;

  function updateNote(value: string) {
    beginPracticeOnInput();
    setDraft((current) => ({ ...current, note: value }));
  }

  function updateLink(value: string) {
    beginPracticeOnInput();
    setDraft((current) => ({ ...current, link: value }));
  }

  async function loadOutputs(confirmed=false) {
    if(loadingOutput.current || !eligibility?.canStart)return;
    // Opening the output scope requires an existing start on the server.
    if(needsStart && !confirmed){setConfirmOutputStart(scopeKey);return;}
    loadingOutput.current=true;
    setOpening(true);setError("");
    try {
      if(confirmed || startPromiseRef.current) await ensurePracticeStarted();
      if(!liveEditor.current)return;
      setConfirmOutputStart(undefined);
      const context=await classRequest<Pick<OutputContext,"id"|"releaseId"|"task"|"blocked">>(
        "open-platform-outputs",{},{course:courseId,task:assignmentId});
      setOpened({key:scopeKey,scope:{...context,started:true,platform:true}});
    } catch(e){setError(e instanceof Error?e.message:"读取课程成果失败，请重试。");}
    finally {loadingOutput.current=false;setOpening(false);}
  }
  const outputPanel=hasOutputs || scopedCases ? <section aria-label={hasOutputs?"课程成果":"运行案例"}>
    {confirmOutputStart===scopeKey && eligibility?.canStart && <PracticeConfirmDialog native title="开始实践并加载成果？"
      kicker={assignment.title} description="需要先在本课程记录实践已开始。加载不会提交回答，也不会更改已有成果。"
      busy={opening} confirmLabel="开始并加载" cancelLabel="暂不开始" onConfirm={()=>void loadOutputs(true)}
      onCancel={()=>setConfirmOutputStart(undefined)}>{error && <p role="alert">{error}</p>}</PracticeConfirmDialog>}
    <AnswerReferenceAlerts missing={invalidQuotes} sources={runtime?.assignments}
      append={value=>updateNote([draft.note,value].filter(Boolean).join("\n"))}/>
    {!hasOutputs ? null : outputScope ? <PracticeOutputs owner={session.userId} d={outputScope} sources={runtime?.assignments} courseRevision={runtime.revision} linked={linked}
      answer={outputText} workflowId={activeWork} runs={outputRuns}
      onSelect={async(input,version,body)=>{
        if(compatibility==="workflow" && (scopedCases || definitionOnly)){
          if(body.type==="workflow")await openOutputWorkflow(outputScope,version.id,body);
          linked.select(input,version,body);
          return;
        }
        if(body.type!=="text" || typeof body.value!=="string" || compatibility==="workflow")throw Error("请在工作流画布中使用此成果。");
        linked.select(input,version,body);
        if(!draft.note.includes(body.value))updateNote([draft.note,body.value].filter(Boolean).join("\n"));
      }}/> :
      <>{needsStart && <p>加载课程成果需要先开始实践。确认后才会记录开始状态。</p>}
        <Button disabled={opening || !eligibility?.canStart} onClick={()=>void loadOutputs()}>{opening?"正在加载成果…":"加载课程成果"}</Button></>}
    {scopedCases && !courseRevision && <p role="alert">未读取到课程版本，请刷新页面后重试。</p>}
    {scopedCases && courseRevision && activeWork && caseScope && <PlatformCases key={JSON.stringify([session.userId,caseScope.id,caseScope.releaseId,activeWork])}
      owner={session.userId} d={caseScope} courseRevision={courseRevision} workflowId={activeWork} inputs={linked.inputs}
      selected={rows} syncHistory={syncHistory} clear={id=>chooseRuns(prev=>prev.filter(item=>item.row.runId!==id))}
      disabled={!operations.canRun} verify={hasOutputs ? linked.verify : ensurePracticeStarted} select={(run,row)=>chooseRuns(prev=>addCaseSelection(prev,{key:scopeKey,run,row},
        caseScope.task.minimumRuns>caseScope.task.cases.length))}/>}
    {!!operations.run.missing.length && <p>运行前请先选择需要的成果。</p>}
  </section> : null;

  const noteField = <Textarea label="练习笔记" placeholder={isInstruction ? "写下你的完成过程、关键状态和验证结果…" : "写下复现命令、结果与边界，或说明平台不能执行的部分…"} value={draft.note} onChange={(event) => updateNote(event.target.value)} rows={isInstruction ? 5 : 3} />;
  const linkField = <TextField label="作品 / 外部链接" placeholder="https://…（可选）" value={draft.link} onChange={(event) => updateLink(event.target.value)} icon={<Link2 size={15} />} />;
  const workBlock = <div className="ef-practice-work">
    {linkedWork ? <div className="ef-practice-linked-work">
      <GitBranch size={18} aria-hidden="true" />
      <div className="ef-practice-linked-copy"><strong>{linkedWork.name}</strong><small>已关联本次实践任务</small><span>{linkedVersionLabel}</span></div>
      <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => setWorkPicker(true)}>更换</button>
      <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => pickWork()}>取消关联</button>
    </div> : <div className="ef-practice-work-actions">
      <Button variant={isInstruction ? "secondary" : "primary"} size="32" icon={<Plus size={15} aria-hidden="true" />} onClick={() => setCreateOpen(true)}>新建工作流并关联</Button>
      <Button variant="secondary" size="32" icon={<Search size={15} aria-hidden="true" />} onClick={() => setWorkPicker(true)}>从我的作品选择</Button>
    </div>}
  </div>;
  const draftHint = <p className="ef-practice-note"><Lock size={13} aria-hidden="true" />{canLinkWork ? "备注、链接或关联作品至少提供一项。" : "请填写备注或链接。"}草稿保存在本机，仅自己可见。</p>;

  const draftSection = <ObjectShellSection icon={<PenLine size={15} />} title="我的练习" description="只有你可见" actions={<Pill tone="quiet">草稿</Pill>}>
    {storageError && <p className="ef-practice-error" role="alert">{storageError}</p>}
    {earlier.length > 0 && loadedDraftKey === draftKey && !draft.note && !draft.link && <details className="ef-practice-work-secondary">
      <summary>查看本机旧草稿（{earlier.length}）</summary>
      {earlier.map((item, index) => <div key={index}>
        <p>{item.revision ? "课程版本 " + item.revision : "版本待核对"} · 仅复制文字和链接，作品与附件需重新选择。</p>
        <p>{item.note.slice(0, 140) || item.link.slice(0, 140)}</p>
        <Button variant="secondary" onClick={() => {
          beginPracticeOnInput();
          setDraft({ ...emptyDraft, note: item.note, link: item.link });
        }}>复制到当前草稿</Button>
      </div>)}
    </details>}
    {isInstruction ? <>
      {noteField}
      {linkField}
      {error && <p className="ef-practice-error" role="alert">{error}</p>}
      {canLinkWork && <details className="ef-practice-work-secondary" open={!!linkedWork}>
        <summary>关联作品（可选）</summary>
        {workBlock}
      </details>}
    </> : <>
      {canLinkWork && workBlock}
      {error && <p className="ef-practice-error" role="alert">{error}</p>}
      {linkField}
      {noteField}
    </>}
    {draft.linkedWorkName && !linkedWork && <p role="status">旧草稿仅保留作品名称，需重新选择版本才能附上作品。</p>}
    {draftHint}
    {browserAI ? <BrowserEvaluation key={draftKey} accountId={session.userId} contextId={draftKey}
      title={assignment.title} submission={[draft.note, draft.link].filter(Boolean).join("\n")}
      criteria={assignment.acceptanceCriteria} /> : null}
  </ObjectShellSection>;

  const requirementsBlock = <details className="ef-practice-requirements-details" open>
    <summary>任务要求</summary>
    {requirements}
  </details>;
  const historySection = attemptHistory.length ? <ObjectShellSection icon={<Clock size={15} />} title="历史回执" description="只读">
    <ul className="ef-practice-attempt-history">
      {attemptHistory.map((attempt) => {
        const withdrawn = !practiceLifecycle().canWithdraw(attempt);
        return <li key={attempt.attemptId} className={withdrawn ? "is-withdrawn" : ""}>
          <span className="ef-practice-attempt-number">第 {attempt.attemptNumber} 次</span>
          <span className="ef-practice-attempt-meta">{formatTime(attempt.submittedAt)}{withdrawn ? ` · 已撤回 · ${attempt.withdrawalSource === "assistant" ? "对话撤回" : "面板撤回"}` : attempt.outcome === "passed" ? " · 已通过" : attempt.outcome === "failed" ? " · 需要修改" : attempt.outcome === "pending" ? " · 待评价" : ""}</span>
          <Link className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32"
            to={practiceDestination({kind:"platform",courseId,assignmentId,attemptId:attempt.attemptId,actionRunId})}>查看回执</Link>
        </li>;
      })}
    </ul>
  </ObjectShellSection> : null;

  const showDraft = !prerequisitesOnly || draft !== emptyDraft || earlier.length > 0 ||
    conflict || error || storageError;
  const draftBody = <div className="ef-practice-draft">
    {eligibilityNotice}
    {historySection}
    {outputPanel}
    {size === "panel" ? requirementsBlock : null}
    {showDraft && (blocked ? <fieldset disabled className="ef-practice-draft-fieldset">{draftSection}</fieldset> : draftSection)}
  </div>;

  const disabledBody = <div className="ef-practice-disabled" role="status">
    <Lock size={20} aria-hidden="true" />
    <div><strong>该实践任务类型已停用</strong><p>问答类检查已属于小练习，不再作为成果任务。原有记录保持不变，本页只读展示任务说明。</p></div>
    <ObjectShellSection title="任务说明"><p>{brief.description}</p></ObjectShellSection>
  </div>;

  const workflowBody = <div className="ef-practice-workflow">
    {eligibilityNotice}
    {historySection}
    {outputPanel}
    <GitBranch size={22} aria-hidden="true" />
    <h3>在作品画布中完成这次实践任务</h3>
    {definitionOnly && assignment.classPractice ? <>
      {courseRevision && activeWork ? <DefinitionWorkspace owner={session.userId} workflowId={activeWork}
        disabled={!eligibility?.canStart} report={setError} open={ensurePracticeStarted}/>
        : <p role="alert">当前入口未读取到可用的作品版本，请重新打开课程。</p>}
    </> : <>
    {!browserWorkflow && <p role="status">{cloudWorkflowDisabledMessage}</p>}
    {browserWorkflow && <p>在画布中运行，回到这里查看练习记录。</p>}
    {scopedCases ? null : workflowTemplateId ? <Button variant={workflowRun ? "secondary" : "primary"} icon={<ArrowRight size={16} aria-hidden="true" />} disabled={!eligibility?.canStart} onClick={() => navigate(workflowLaunchUrl({ courseId, assignmentId, workflowTemplateId }, actionRunId))}>进入工作流画布</Button> : <p className="ef-practice-error">该实践任务尚未配置可用的工作流模板。</p>}
    {workflowTemplateId && eligibility?.canStart ? <section className="ef-practice-workflow-runs" aria-label="本次练习的运行记录">
      {!scopedCases && workflowRunList === "loading" ? <p role="status">正在读取本次练习的运行…</p> : null}
      {!scopedCases && workflowRunList === "failed" ? <p role="alert">运行记录暂时无法读取。<button type="button" onClick={() => setWorkflowRunRefresh(current => current + 1)}>重新读取</button></p> : null}
      {!scopedCases && workflowRunList === "ready" && !workflowRuns.length ? <p>本次练习暂无已完成的运行。</p> : null}
      {!scopedCases && workflowRuns.length ? <label>查看运行记录
        <select aria-label="查看运行记录" value={workflowRun?.runId ?? ""} onChange={event => setSelectedWorkflowRunId(event.target.value)}>
          {!workflowRun ? <option value="">请选择已完成的运行</option> : null}
          {workflowRuns.map(candidate => <option key={candidate.runId} value={candidate.runId}>v{candidate.revision} · {formatTime(candidate.finishedAt ?? candidate.createdAt)} · {workflowRunSummary(candidate, 80)}</option>)}
        </select>
      </label> : null}
      {!scopedCases && workflowRunList === "ready" && requestedWorkflowRunId && !workflowRuns.some(candidate => candidate.runId === requestedWorkflowRunId) ? <p role="status">带回的运行与当前任务或课程版本不匹配。历史记录保留，请重新运行或选择当前版本的记录。</p> : null}
    </section> : null}
    </>}
    {error && <p className="ef-practice-error" role="alert">{error}</p>}
  </div>;

  const returnToLearning = onReturn ?? (() => navigate(`/courses/${encodeURIComponent(courseId)}`));
  function learnMissingKnowledge(nodeId: string) {
    const micro = applicationServices.microLearningRepository.getPath(nodeId, { courseId, mode: "learn",pathId:pendingPaths.get(nodeId) });
    if (micro) {
      const target = createMicroLearningNavigation(nodeId, { courseId, pathId: micro.id, returnTo: `/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(assignmentId)}` });
      navigate(target.to, { state: target.state });
      return;
    }
    navigate(`/courses/${encodeURIComponent(courseId)}?focus=knowledge:${encodeURIComponent(nodeId)}`);
  }

  const overlay=workPicker ? workPickerOverlay : undefined;
  const body=!resultLoaded || loadedDraftKey!==draftKey ? <PracticeSkeleton/> :
    viewState==="disabled" ? disabledBody : viewState==="workflow" ?
      prerequisitesOnly ? <>{eligibilityNotice}{historySection}{size==="panel" && requirementsBlock}</> : workflowBody :
      draftBody;
  const panelExpand = size === "panel"
    ? <PanelActions expand={{ kind: "page", href: issuedPosition ?
      practiceAddressPath(courseId,assignmentId,{edition:issuedPosition.edition,point:issuedPosition.point,chapterId:issuedPosition.chapter,lessonId:issuedPosition.lesson,positionId:issuedPosition.position,direct:true}):
      practiceDestination({kind:"platform",courseId,assignmentId,revision:requestedRevision}) }} />
    : null;
  const footer=<div className="ef-practice-footer">
    <span role="status">{blocked ? "暂不可开始" : viewState!=="draft" ? "自主练习" :
      storageError ? "本机保存异常" : draft===restoredDraft ? "本机草稿" : "自动保存于 "+savedLabel}</span>
    <div>{panelExpand}<Button variant="secondary" size="32" onClick={returnToLearning}>{returnLabel || "返回课程"}</Button></div>
  </div>;
  const tools = <div className="ef-practice-tools">
    {size === "panel" && returnLabel && <button type="button" className="ef-ui-btn ef-ui-btn--ghost ef-ui-btn--32" onClick={returnToLearning}><ArrowLeft size={15} />{returnLabel}</button>}
    {size === "immersive" ? <button type="button" className="ef-home-icon" onClick={returnToLearning} aria-label="返回学习来源" title="返回学习来源"><ArrowLeft size={15} /></button> : null}
    {onClose ? <button type="button" className="ef-home-icon" onClick={onClose} aria-label="关闭实践任务面板"><X size={15} /></button> : null}
  </div>;

  const kicker=actionRunId?"本次行动 · 自主练习":"自主练习";
  const currentPoint=positions.length===1 ? nodeTitle.get(positions[0].id) : undefined;
  const context = <span>{courseTitle}{chapter ? ` · ${chapter.title}` : ""}{currentPoint && " · "+currentPoint} · 约 {assignment.estimatedMinutes ?? 25} 分钟</span>;

  if (size === "immersive") {
    const centerStage = viewState === "workflow" || viewState === "disabled" || (blocked && viewState === "draft");
    return <main className="ef-practice-page">
      <EduFlowAssistant contextLabel={assignment.title} context={assistantContext}/>
      <ObjectShell size="immersive" className="ef-practice-shell" title={assignment.title} kicker={kicker} context={context} icon={<Wrench size={17} />} badge={<Pill tone="quiet">无需提交</Pill>} tools={tools} overlay={overlay} stage={<div className={centerStage ? "ef-practice-stage-group is-centered" : "ef-practice-stage-group"}>{body}</div>} inspector={requirements} inspectorTitle="任务说明" footer={footer} />
      {createOpen && <CreateAnswerWork close={()=>setCreateOpen(false)} choose={pickWork} fail={setError}/>}
    </main>;
  }

  return <ObjectShell size="panel" className="ef-practice-shell" title={assignment.title} kicker={kicker} context={context} icon={<Wrench size={17} />} badge={<Pill tone="quiet">无需提交</Pill>} tools={tools} footer={footer} overlay={overlay}>
    {body}

    {createOpen && <CreateAnswerWork close={()=>setCreateOpen(false)} choose={pickWork} fail={setError}/>}
  </ObjectShell>;
}

function formatTime(value?: string) {
  return value ? new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "未知";
}

function workflowRunSummary(run: WorkflowRunV2, limit: number) {
  const output = readableAnswer(run.output) ?? (run.output === undefined ? "已完成" : JSON.stringify(run.output));
  return output.replace(/\s+/g, " ").slice(0, limit);
}

function PracticeSkeleton() {
  return <div className="ef-practice-skeleton" role="status" aria-label="正在加载实践任务"><span /><span /><span /><span /></div>;
}
