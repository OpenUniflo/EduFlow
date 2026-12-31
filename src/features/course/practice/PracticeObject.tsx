import { independentPlatformPractice, usePracticePreview } from "../classroom/practicePreviewContext";
import { practicePosition } from "../classroom/TaskRound";
import { projectCourseProgress } from "../path/courseLearnerProjection";
import {PracticeConfirmDialog,useSubmitConfirmation} from "./PracticeConfirmDialog";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import {adviceKey,adviceOrigin,assignedPracticePlaces,platformNextPractice,practiceAddressPath,practiceAdvice,type PracticeAdvice} from "../path/platformNextPractice";
import {verifyCaseHistory} from "./verifyCaseHistory";
import {SubmittedCases} from "./SubmittedCases";
import {ResultChoices,SelectedResults} from "./SelectedResults";
import {selectedSubmission} from "./resultDelivery";
import {projectedDelivery,requiredCases} from "./resultContract";
import {bindRun,submissionRun} from "../learningPoints/runBinding";
import {courseEditionLabel,practiceOrigin,matchesOrigin} from "@/shared/learning/courseLocations";
import {pointAddresses} from "../classroom/coursePlacements";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {assertPreviewUnchanged,submitPractice} from "./practiceCommand";
import {completionLabel,practiceCriterion,practiceStatus} from "@/shared/learning/assignmentCompletion";
import {practiceOutputText} from "@/shared/learning/practiceBoundary";
import {practiceLifecycle} from "@/shared/learning/practiceLifecycle";
import { definitionHasFixedReferences } from "../../workflow/domain/v2/runReferences";
import { sameWorkflowLaunch } from "@/shared/learning/workflowLaunch";
import { earlierPracticeDrafts, parsePracticeDraft, practiceDraftAddress } from "./practiceDraftStorage";
import {addCaseSelection,localPlatformCases,platformRunLists,reconcileCaseHistory,type CaseSelection} from "./platformCaseRun";
import {DefinitionWorkspace,PlatformCases} from "./PlatformCases";
import {definitionSubmission} from "./definitionDelivery";
import {freezeWork} from "../classroom/WorkPreview";
import {submissionSummary} from "./resultPresentation";
import {practiceOperations} from "../learningPoints/outputContract";
import {browserApi,openOutputWorkflow} from "../classroom/taskReview";
import { historicalPendingResult, savedPracticeFeedback } from "@/shared/learning/assignmentPresentation";
import {workflowCopyId} from "../learningPoints/outputSnapshot";
import {selectedPracticeRuns} from "../classroom/model";
import {missingQuotedText} from "../classroom/outputPresentation";
import {AnswerReferenceAlerts,PracticeOutputs,SelectedInputs} from "../classroom/PracticeOutputs";
import {PracticeGapLinks} from "./PracticeGapLinks";
import {usePracticeInputs,type OutputContext} from "../classroom/usePracticeInputs";
import {classRequest, observeClasswork} from "../classroom/client";
import { courseMicroAsset, pendingLearnPath } from "../requiredMicro";
import { matchesPublishedEdition, type CourseRuntimeData } from "../runtime/courseRuntime";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { checkFileCopies } from "@/features/workflow/browser/localFiles";
import { assertSubmissionSafe } from "@/shared/learning/submissionPrivacy";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { BrowserEvaluation } from "@/features/learning/BrowserEvaluation";
import { browserAI, browserFirstRelease, browserWorkflow } from "@/shared/browser/release";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, ChevronDown, Clock, FileText, GitBranch, PenLine,
  Link2, LoaderCircle, Lock, Plus, RefreshCw, RotateCcw, Search, Send, Wrench, X
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useId, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { applicationServices, refreshLearnerState } from "@/app/services/applicationServices";
import { userKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import type { MockSession } from "@/features/auth/types";
import { courseAssignmentEligibility } from "@/features/course/assignmentExperience";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import type { CourseAssignment } from "@/features/course/types";
import { workflowLaunchUrl } from "@/features/learning/progress/progressService";
import { cloudWorkflowDisabledMessage } from "@/features/workflow/repository/v2/WorkflowApiV2";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import type { WorkflowRunV2 } from "@/features/workflow/domain/v2/types";
import { FrozenRunResult, readableAnswer } from "@/features/workflow/editor/v2/RunOutput";
import { AnswerWorkPicker, CreateAnswerWork } from "./AnswerWorkPicker";
import { LinkedWorkDetails } from "./LinkedWorkDetails";
import { freezeAnswerWork } from "./answerSelection";
import type { WorkSelection } from "./linkedAnswer";
import type { ActionData, ActionRun } from "@/features/actions/model";
import { apiRequest, ApiRequestError } from "@/shared/api/apiClient";
import { assignmentReviewCriteria, summarizeAssignmentAttempts, type AssignmentAttemptHistoryItem, type AssignmentFeedback, type AssignmentResponse, type AssignmentResult } from "@/shared/learning/assignmentAttempt";
import { satisfiesTeachingPrerequisite } from "@/shared/learning/teachingPrerequisites";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import { ObjectShell, ObjectShellSection } from "@/shared/ui/ObjectShell";
import { Button } from "@/shared/ui/Button";
import { Pill } from "@/shared/ui/Pill";
import { PanelActions } from "@/features/home/PanelActions";
import { Textarea, TextField } from "@/shared/ui/Field";
import {
  aiEvaluationAvailable, workFields, buildPracticeResponse, canSubmitPractice, draftFromPracticeResult, evaluatorOptions, practiceAttemptKicker,
  practiceChecklist, practiceChecklistCounts, practiceCompatibility, practiceEvaluatorLabel, practiceOutcomeView, practiceWithdrawConfirmation,
  learnerPracticeBrief, practiceResultActions, practiceViewState, shouldStartPracticeOnInput,
  type PracticeDraft, type PracticeEvaluator
} from "./practiceModel";
import { PrivateWorkflowReviewer, SubmissionAttachments } from "./PrivateWorkflowReviewer";
import "./practice.css";

type LoadedResult = AssignmentResult;

const emptyDraft: PracticeDraft = { note: "", link: "", attachmentIds: [], attachmentNames: [] };
type EvaluationPhase = "idle" | "checking" | "evaluating" | "done" | "failed" | "handed_off";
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

/**
 * One practice object for the Home side panel and the assignment immersive
 * route. It keeps the real Attempt/PerformanceResult authorities: the client
 * never chooses pass/fail and the AI evaluator path never writes.
 */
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
        {submittedOpen ? <p className="ef-practice-note">这次提交的内容已保存为只读记录；再次提交会生成新的尝试。</p> : null}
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

/** Resolve before mounting autosave, editing or evaluation. A later successful
 * submission stays on the same object, independent of the new suggestion. */
function PracticeVisit({address,original,...props}:PracticeObjectProps & {
  address?:PracticeAdvice;original?:ReturnType<typeof practiceOrigin>;
}){
  const [params,setParams]=useSearchParams();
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
  function submitted(id:string){
    props.onSubmitted?.(id);
    if(!selected)return;
    if(size==="panel")props.onAddress?.({...selected,direct:true});
    else if(params.has("recommended")){
      const next=new URLSearchParams(params);
      next.delete("recommended");
      setParams(next,{replace:true,state:location.state});
    }
  }
  return <CurrentPractice {...props} issuedPosition={position} onSubmitted={submitted}/>;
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
        <PracticePreview key={identity} practice={practice} position={position} blocked={blocked} panel={props.size==="panel"}
          close={()=> (props.onReturn ?? props.onClose)?.()} />
      </Suspense>;
    }
  }
  return <PracticeEditor key={identity} {...props} runtime={runtime}/>;
}

function PracticeEditor({ runtime, session, courseId, assignmentId, revision: requestedRevision, attemptId: requestedAttemptProp, size, onClose, onReturn, returnLabel, assistantSessionId, onSubmitted, onResultPassed, onOpenNextStep,issuedPosition }: CurrentPracticeProps & {runtime:CourseRuntimeData|null}) {
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = usePracticeParams(size);
  const actionRunId = searchParams.get("actionRunId") || undefined;
  const requestedAttemptId = requestedAttemptProp || (size==="immersive"?searchParams.get("attemptId"):undefined) || undefined;
  const repeatAttemptId = requestedAttemptId ? undefined : searchParams.get("repeatAttemptId") || undefined;
  const requestedWorkflowRunId = searchParams.get("workflowRun") ?? "";
  const assistantContext=useMemo(()=>({
    workspace:"courses" as const,experienceMode:"learn" as const,presentation:"practice",
    courseId,assignmentId,revision:runtime?.revision,actionRunId,repeatAttemptId,
    userRole:session.role,capabilities:session.capabilities,
  }),[courseId,assignmentId,runtime?.revision,actionRunId,repeatAttemptId,session.role,session.capabilities]);
  const displayed = useMemo(() => ({courseRevision:runtime?.revision, expectedUserId:session.userId}),
    [runtime?.revision,session.userId]);
  const liveEditor = useRef(true);
  useLayoutEffect(() => {
    liveEditor.current = true;
    return () => { liveEditor.current = false; };
  }, []);
  const assignment = runtime?.assignments.find((item) => item.id === assignmentId);
  const evaluatorGroupId = useId();
  const compatibility = practiceCompatibility(assignment);
  const workflowTemplateId = compatibility === "workflow" ? assignment?.workflowTemplateId : undefined;
  const selectedResults=compatibility==="workflow" && projectedDelivery(assignment?.classPractice?.submissionMode);
  const definitionOnly=compatibility==="workflow" && assignment?.classPractice?.submissionMode==="definition";
  const versionedRuns = coursePreviewEnabled && browserWorkflow && !browserFirstRelease;
  const courseRevision = versionedRuns ? runtime?.revision : undefined;
  const isInstruction = assignment?.mode === "instruction";
  const canLinkWork = coursePreviewEnabled && !browserFirstRelease && isInstruction && compatibility==="unified";
  const [draft, setDraft] = useState<PracticeDraft>(emptyDraft);
  const aiAvailable = !browserAI && !draft.linkedWork && aiEvaluationAvailable(compatibility, assignment?.acceptanceCriteria);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<LoadedResult | null>(null);
  const [attemptHistory, setAttemptHistory] = useState<AssignmentAttemptHistoryItem[]>([]);
  type OwnedHistory=Awaited<ReturnType<typeof applicationServices.learnerStateService.getAssignmentResult>>;
  const [actionExecution,setActionExecution]=useState<OwnedHistory["action"]>();
  const [earlierCounts,setEarlierCounts]=useState({total:0,withdrawn:0});
  function applyOwnedHistory(data:OwnedHistory){
    const items=data.history??[];
    const shown=summarizeAssignmentAttempts(items);
    setAttemptHistory(items);
    setActionExecution(data.action);
    setEarlierCounts({total:(data.summary?.totalSubmissions??shown.totalSubmissions)-shown.totalSubmissions,
      withdrawn:(data.summary?.withdrawnSubmissions??shown.withdrawnSubmissions)-shown.withdrawnSubmissions});
  }
  const [withdrawingAttemptId, setWithdrawingAttemptId] = useState<string | null>(null);
  const [withdrawCandidateId, setWithdrawCandidateId] = useState<string | null>(null);
  const [latestAttemptNumber, setLatestAttemptNumber] = useState<number | undefined>(undefined);
  const [resultLoaded, setResultLoaded] = useState(false);
  const [resultError, setResultError] = useState("");
  const [readError,setReadError]=useState<"unavailable"|"retry">();
  const {confirming,setSubmitTrigger,cancelSubmit}=useSubmitConfirmation();
  const [frozen,setFrozen]=useState<{payload:AssignmentResponse;inputs?:Record<string,string>}>();
  const [evaluator, setEvaluator] = useState<PracticeEvaluator>(aiAvailable ? "ai" : "teacher");
  const [busy, setBusy] = useState(false);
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
  const [evaluationPhase, setEvaluationPhase] = useState<EvaluationPhase>("idle");
  const [evaluationError, setEvaluationError] = useState("");
  const [evaluationElapsed, setEvaluationElapsed] = useState(0);
  const [revisionBase, setRevisionBase] = useState<LoadedResult | null>(null);
  const [editingAttemptNumber, setEditingAttemptNumber] = useState<number | undefined>(undefined);
  const [startingRevision, setStartingRevision] = useState(false);
  const repeatRequest = useRef<{ scope:string; body:string } | null>(null);
  const [repeatSwitch, setRepeatSwitch] = useState<{ scope:string; body:string; title:string } | null>(null);
  const [nextStep, setNextStep] = useState<PracticeNextStep | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [submittedOpen, setSubmittedOpen] = useState(false);
  const [workPicker, setWorkPicker] = useState(false);
  const linkedWork=draft.linkedWork;
  const [previewOpen, setPreviewOpen] = useState(false);
  const [loadedDraftKey, setLoadedDraftKey] = useState("");
  const [savedAt, setSavedAt] = useState(() => new Date());
  const [createOpen, setCreateOpen] = useState(false);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRunV2[]>([]);
  const [selectedWorkflowRunId, setSelectedWorkflowRunId] = useState(requestedWorkflowRunId);
  const [workflowRunList, setWorkflowRunList] = useState<"loading" | "ready" | "failed">("loading");
  const [workflowRunRefresh, setWorkflowRunRefresh] = useState(0);
  const snapshotRef = useRef<HTMLDivElement | null>(null);
  const startPromiseRef = useRef<Promise<void> | null>(null);
  const evaluationRead = useRef<AbortController|null>(null);
  useLayoutEffect(()=>()=>evaluationRead.current?.abort(),[]);
  const { key: draftKey, prefix, legacy } = practiceDraftAddress({
    account: session.userId, course: courseId, task: assignmentId, revision: runtime?.revision,
    action: actionRunId, versioned: coursePreviewEnabled && !browserFirstRelease,
  });
  const [earlier, setEarlier] = useState<ReturnType<typeof earlierPracticeDrafts>>([]);
  const [storageError, setStorageError] = useState("");
  const [restoredDraft, setRestoredDraft] = useState<PracticeDraft>(emptyDraft);
  const [repeatNotice, setRepeatNotice] = useState("");
  const [repeatResolved,setRepeatResolved] = useState(false);
  const historySummary = useMemo(() => summarizeAssignmentAttempts(attemptHistory), [attemptHistory]);

  // Reading an existing receipt never starts a new assessment. Poll only an
  // assessment already in flight. An unclaimed request can be started explicitly.
  function showSavedResult(value: LoadedResult | null, justRequested = false) {
    evaluationRead.current?.abort();
    setResult(value);
    setReadError(undefined);
    setEvaluationPhase("idle");
    setEvaluationError("");
    if (requestedAttemptId || browserAI || value?.outcome !== "pending" || value.evaluatorKind !== "ai") return;
    setEvaluator("ai");
    if (value.evaluation?.status === "failed") {
      setEvaluationPhase("failed");
      setEvaluationError(evaluationFailureCopy(value.evaluation.errorCode));
    } else if (value.evaluation?.status === "handed_off") setEvaluationPhase("handed_off");
    else if (value.evaluation?.status === "running" || justRequested) setEvaluationPhase("evaluating");
  }

  useEffect(() => {
    if (browserFirstRelease && navigator.onLine) void refreshLearnerState(session.userId).catch(() => undefined);
  }, [session.userId, courseId, assignmentId]);
  useEffect(() => applicationServices.learningProgressRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => applicationServices.userKnowledgeRepository.subscribe(() => setRevision((value) => value + 1)), []);
  useEffect(() => { if (!aiAvailable) setEvaluator("teacher"); }, [aiAvailable]);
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
  const paused=Boolean(resultLoaded && (busy || startingRevision || revisionBase || confirming || repeatSwitch ||
    withdrawingAttemptId || withdrawCandidateId || conflict || evaluationPhase==="checking" || evaluationPhase==="evaluating" ||
    (!result && !readError && (repeatAttemptId || draft!==restoredDraft || linkedWork || workPicker || previewOpen || createOpen))));
  function receiveReceipt(data:OwnedHistory,notice?:ReceiptNotice){
    const loaded=data.result?.attemptId===repeatAttemptId ? null : data.result;
    const historyNumber=(data.history??[]).reduce((n,item)=>Math.max(n,item.attemptNumber),0);
    applyOwnedHistory(data);
    setLatestAttemptNumber(data.result?.attemptNumber ?? (historyNumber || undefined));
    showSavedResult(loaded,notice?.evaluationPending && notice.attemptId===loaded?.attemptId);
    if(!loaded)setNextStep(null);
  }
  function receiptReadFailure(error:unknown) {
    if(receiptUnavailable(error)) {
      showSavedResult(null);setAttemptHistory([]);setLatestAttemptNumber(undefined);setActionExecution(undefined);
      setEarlierCounts({total:0,withdrawn:0});setNextStep(null);setReadError("unavailable");
    } else setReadError("retry");
  }
  const retryReceipt=useReceiptReads({
    courseId,assignmentId,actionRunId,currentAttempt:result?.attemptId,paused,
    resume:!resultLoaded || Boolean(result || readError),
  }, (signal,notice)=>{
    // Read the current effective receipt, which may be an earlier submission
    // after a withdrawal. A write notice never supplies a replacement result.
    void applicationServices.learnerStateService
      .getAssignmentResult(courseId,assignmentId,actionRunId,requestedAttemptId,undefined,undefined,signal)
      .then(data=>{if(!signal.aborted) receiveReceipt(data,notice);})
      .catch(error=>{if(!signal.aborted) receiptReadFailure(error);})
      .finally(()=>{if(!signal.aborted)setResultLoaded(true);});
  });
  useEffect(() => {
    if (evaluationPhase !== "evaluating") { setEvaluationElapsed(0); return; }
    const startedAt = Date.now();
    setEvaluationElapsed(0);
    const timer = setInterval(() => setEvaluationElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1_000);
    return () => clearInterval(timer);
  }, [evaluationPhase]);

  useEffect(() => {
    if (browserAI || evaluationPhase !== "evaluating" || !result || result.outcome !== "pending") return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    const tick = async () => {
      if (!live) return;
      try {
        const received = await applicationServices.learnerStateService.getAssignmentResult(courseId, assignmentId, actionRunId, requestedAttemptId);
        if (!live) return;
        const latest=received.result;
        if (latest && latest.attemptId === result.attemptId) {
          if (latest.outcome !== "pending") {
            setResult(latest);
            applyOwnedHistory(received);
            setEvaluationPhase("done");
            await refreshLearnerState(session.userId).catch(() => undefined);
            return;
          }
          if (latest.evaluation?.status === "running") setResult(latest);
          if (latest.evaluation?.status === "failed") { setResult(latest); setEvaluationPhase("failed"); setEvaluationError(evaluationFailureCopy(latest.evaluation.errorCode)); return; }
          if (latest.evaluation?.status === "handed_off") { setResult(latest); setEvaluationPhase("handed_off"); return; }
        }
      } catch { /* transient poll failure is retried */ }
      if (Date.now() - startedAt > 180_000) { setEvaluationPhase("failed"); return; }
      timer = setTimeout(tick, 2_500);
    };
    timer = setTimeout(tick, 2_500);
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [actionRunId, assignmentId, courseId, evaluationPhase, result?.attemptId, result?.outcome, session.userId]);

  const passedNotified = useRef<string | null>(null);
  useEffect(() => {
    if (requestedAttemptId || !result || result.outcome !== "passed" || result.attemptId === passedNotified.current) return;
    passedNotified.current = result.attemptId;
    onResultPassed?.(result.attemptId);
  }, [onResultPassed, result?.attemptId, result?.outcome]);

  useEffect(() => {
    let active = true;
    setStorageError("");
    setEarlier([]);
    setDraft(emptyDraft);
    setRestoredDraft(emptyDraft);
    setSubmitTrigger(null);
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
  }, [draftKey, prefix, legacy, session.userId, setSubmitTrigger]);

  // Only the explicit “补充后再交” navigation requests a prefill. Never put
  // an answer in the URL or navigation state. The destination verifies both
  // owned runs and the exact receipt before using it as an editable baseline.
  const repeatSource = size === "immersive" ? location.state?.practiceRevision : undefined;
  const awaitingRepeat = Boolean(repeatSource && !repeatResolved && actionRunId && repeatSource.target === actionRunId &&
    repeatSource.account === session.userId && resultLoaded && loadedDraftKey === draftKey && !readError &&
    !result && !requestedAttemptId && actionExecution?.eligibility.canStart);
  useEffect(() => {
    if (!awaitingRepeat || !actionExecution) return;
    const skip = (message:string) => { setRepeatResolved(true); setRepeatNotice(message); };
    const unavailable = "无法核对上次提交，未带入内容。可从行动记录查看原件。";
    if (!runtime?.revision || runtime.revision !== repeatSource.revision ||
        !actionExecution.repeatedFromRunId || actionExecution.repeatedFromRunId !== repeatSource.source ||
        typeof repeatSource.attemptId !== "string" || !repeatSource.attemptId) return skip(unavailable);
    if (storageError) return skip("本机草稿暂时无法核对，未带入上次提交。");
    if (draft !== emptyDraft || restoredDraft !== emptyDraft) {
      return skip("已保留本次行动的草稿。上次提交可在行动记录中查看。");
    }
    const controller = new AbortController();
    void applicationServices.learnerStateService.getAssignmentResult(
      courseId, assignmentId, actionExecution.repeatedFromRunId, repeatSource.attemptId, undefined, undefined, controller.signal,
    ).then(({result: previous, snapshot, summary}) => {
      if (controller.signal.aborted || !liveEditor.current) return;
      if (!previous || previous.outcome !== "failed" || previous.attemptId !== repeatSource.attemptId ||
          !snapshot || snapshot.withdrawnAt || snapshot.actionRunId !== repeatSource.source ||
          snapshot.attemptId !== previous.attemptId || snapshot.location?.revision !== runtime.revision ||
          summary.latestCountingSubmission?.attemptId !== previous.attemptId) return skip(unavailable);
      setRepeatResolved(true);
      const next = draftFromPracticeResult(previous.response, previous.attachments);
      // As with a restored local draft, don't write until the learner edits.
      setRestoredDraft(next); setDraft(next);
      setRevisionBase(previous);
      setEvaluator(aiAvailable && previous.evaluatorKind === "ai" ? "ai" : "teacher");
    }).catch(() => { if (!controller.signal.aborted && liveEditor.current) skip(unavailable); });
    return () => controller.abort();
  }, [actionExecution, aiAvailable, assignmentId, awaitingRepeat, courseId, draft, repeatSource, restoredDraft,
    runtime?.revision, storageError]);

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

  useEffect(() => {
    if (!confirming && !workPicker && !previewOpen && !withdrawCandidateId && !repeatSwitch) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if(confirming && busy || withdrawingAttemptId || repeatSwitch && startingRevision)return;
      // Match the overlay render priority so Escape closes the layer on top.
      if (workPicker) setWorkPicker(false);
      else if (confirming) cancelSubmit();
      else if (withdrawCandidateId) setWithdrawCandidateId(null);
      else if (repeatSwitch) setRepeatSwitch(null);
      else setPreviewOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, cancelSubmit, confirming, previewOpen, repeatSwitch, startingRevision, withdrawCandidateId, withdrawingAttemptId, workPicker]);

  useEffect(() => {
    if (!repeatAttemptId || actionRunId || !assignment) return;
    if (!startPromiseRef.current) {
      window.dispatchEvent(new Event("eduflow:learner-action-start"));
      startPromiseRef.current = applicationServices.learnerStateService
        .startAssignment(courseId, assignmentId, undefined, true, repeatAttemptId, displayed)
        .then(() => liveEditor.current ? refreshLearnerState(session.userId) : undefined);
    }
    let live = true;
    void startPromiseRef.current.catch(reason => {
      if (live && !recordConflict(reason)) setResultError("再次实践暂时无法启动，请重新打开任务。");
    });
    return () => { live = false; };
  }, [actionRunId, assignment, assignmentId, courseId, displayed, recordConflict, repeatAttemptId, session.userId]);

  useEffect(() => {
    if (size !== "immersive" || typeof window === "undefined") return;
    function onKeyDown(event: KeyboardEvent) {
      if (!shouldHandleShellEscape(event)) return;
      if (confirming || workPicker || previewOpen || withdrawCandidateId || repeatSwitch) return;
      event.preventDefault();
      if (onReturn) onReturn(); else navigate(`/courses/${encodeURIComponent(courseId)}`);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirming, courseId, navigate, onReturn, previewOpen, repeatSwitch, size, withdrawCandidateId, workPicker]);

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
  const unverified=!actionRunId && assignmentStatus==="unverified";
  const blocked = Boolean(actionRunId && !actionExecution || eligibility && !eligibility.canStart && !eligibility.viewOnly);

  useEffect(() => {
    if (!runtime || unverified || !result || result.outcome !== "passed") { setNextStep(null); return; }
    let live = true;
    void applicationServices.learnerStateService.getNavigation(courseId).then((decision) => {
      if (!live) return;
      const action = decision.nextAction;
      const micro = action.resourceKind==="micro" && action.nodeId ? applicationServices.microLearningRepository.getPath(action.nodeId, { courseId, mode: "learn",pathId:action.resourceId }) : null;
      const targetAssignment = action.resourceKind === "assignment" && action.resourceId ? runtime.assignments.find((item) => item.id === action.resourceId) : null;
      const title = targetAssignment?.title ?? micro?.title ?? (action.nodeId ? nodeTitle.get(action.nodeId) : undefined) ?? (action.resourceKind === "course" ? runtime.course.title : undefined);
      if (!title) { setNextStep(null); return; }
      setNextStep({
        title,
        minutes: micro?.estimatedMinutes ?? targetAssignment?.estimatedMinutes,
        nodeId: action.nodeId,
        resourceKind: action.resourceKind,
        resourceId: action.resourceId,
        ...(coursePreviewEnabled && targetAssignment && runtime.course.courseType!=="personal"?{advice:practiceAdvice(decision)}:{}),
        microPathId: micro?.id
      });
    }).catch(() => { if (live) setNextStep(null); });
    return () => { live = false; };
  }, [courseId, nodeTitle, result?.attemptId, result?.outcome, revision, runtime, unverified]);
  const hasResult = Boolean(result);
  const viewState = practiceViewState({ compatibility, hasResult, confirming });
  const canSubmit = !unverified && canSubmitPractice(compatibility);
  const [choices,chooseRuns]=useState<CaseSelection[]>([]);
  const contract=!requestedAttemptId && coursePreviewEnabled && !browserFirstRelease && !actionRunId && !blocked ? assignment?.outputContract : undefined;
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
  const fieldScope=JSON.stringify([scopeKey,activeWork,linked.inputs,rows.map(r=>r.runId)]);
  const [sharing,setSharing]=useState<{scope:string;fields:Set<string>}>();
  const sharedFields=sharing?.scope===fieldScope?sharing.fields:new Set<string>();
  const completeCases=definitionOnly || !scopedCases || (caseScope && matchingRun &&
    selectedPracticeRuns(caseScope.task,rows,matchingRun.row.document.definition.revision));
  const proofOnly=caseScope?.task.submissionMode==="runs";
  const caseResults=!definitionOnly && !selectedResults && scopedCases && caseScope ? rows.map(row=>({
    caseId:row.caseId,runId:row.runId,revision:row.document.definition.revision,
    name:caseScope.task.cases.find(c=>c.id===row.caseId)?.name??"",output:proofOnly ? null : row.output,
  })) : undefined;
  const workflowRun = definitionOnly ? undefined : scopedCases ? matchingRun?.run : workflowRuns.find(run => run.runId === selectedWorkflowRunId);
  const response: AssignmentResponse | null = compatibility === "workflow"
    ? workflowRun ? { kind: "workflow", runId: workflowRun.runId } : null
    : buildPracticeResponse(compatibility, draft);
  const [opening,setOpening]=useState(false);
  const [confirmOutputStart,setConfirmOutputStart]=useState<string>();
  const loadingOutput=useRef(false);
  const needsStart=!requestedAttemptId && (practiceState?.unverifiedStart || !["started","in-progress","needs_revision"].includes(assignmentStatus??"")) && shouldStartPracticeOnInput({
    status:assignmentStatus,canStart:!!eligibility?.canStart,alreadyRequested:false,
  });
  const operations=practiceOperations(eligibility,contract?.references??[],assignment?.classPractice?.submissionMode,linked.selected);
  const outputText=assignment ? practiceOutputText(assignment,response) : undefined;
  const invalidQuotes=compatibility==="workflow" ? [] : missingQuotedText(linked.submission.selected,outputText);
  const ready = !invalidQuotes.length && !conflict && !awaitingRepeat && loadedDraftKey === draftKey && (definitionOnly ? Boolean(activeWork && localCases) : Boolean(response))
    && !!completeCases && (!contract || operations.canPrepareSubmit) && !opening;
  const submitting = busy;

  if(readError==="unavailable" || (readError && !result)) return <div className="ef-practice-empty" role="alert">
    {readError==="unavailable"?"找不到这项实践任务或已无查看权限。":"暂时无法读取提交，请检查网络后重试。"}
    <Button size="32" variant="secondary" onClick={retryReceipt}>重新读取</Button>
    {onClose && <Button size="32" variant="secondary" onClick={onClose}>关闭</Button>}
  </div>;
  if (!runtime || !assignment) {
    return <ObjectShell size={size === "immersive" ? "immersive" : "panel"} title="实践任务不存在" kicker="实践任务" context="页面数据" stage={<p className="ef-practice-empty">当前课程或实践任务不存在，无法开始提交。</p>}><p className="ef-practice-empty">当前课程或实践任务不存在，无法开始提交。</p></ObjectShell>;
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
    if (requestedAttemptId || !shouldStartPracticeOnInput({ status: assignmentStatus, canStart: Boolean(eligibility?.canStart), alreadyRequested: false })) return Promise.resolve();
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
      if (!recordConflict(reason)) setError("任务启动失败，提交时将重试。");
    });
  }

  function pickWork(item?: WorkSelection) {
    beginPracticeOnInput();
    setWorkPicker(false);
    setCreateOpen(false);
    setDraft(current=>({...current,...workFields(item)}));
  }

  async function runEvaluation(attemptId: string, handoff = false) {
    if (requestedAttemptId || !liveEditor.current) return;
    evaluationRead.current?.abort();
    const controller = new AbortController();
    evaluationRead.current = controller;
    const { signal } = controller;
    const service = applicationServices.learnerStateService;
    setEvaluationPhase("checking"); setEvaluationError("");
    let commandError = "";
    try {
      if (handoff) await service.handoffAssignmentEvaluation(courseId, assignmentId, attemptId);
      else await service.evaluateAssignment(courseId, assignmentId, attemptId, session.userId);
    } catch (failure) {
      if (signal.aborted) return;
      commandError = failure instanceof Error ? failure.message : "未收到评价操作的确认。";
    }
    if (signal.aborted) return;
    // A handoff can return an already-final result. Neither command supplies
    // a trustworthy reviewer, timestamp or current receipt after a race.
    try {
      const read = (id?: string) => service.getAssignmentResult(courseId, assignmentId, actionRunId, id, undefined, undefined, signal);
      const exact = await read(attemptId);
      if (signal.aborted) return;
      const same = exact.result?.attemptId === attemptId && exact.snapshot?.attemptId === attemptId &&
        !exact.snapshot.withdrawnAt && exact.summary.latestCountingSubmission?.attemptId === attemptId;
      const received = same ? { ...exact, action: actionExecution } : await read();
      if (signal.aborted) return;
      receiveReceipt(received);
      if (commandError && same && received.result?.outcome === "pending" &&
          !["handed_off", "running"].includes(received.result.evaluation?.status ?? "")) {
        setEvaluationError(commandError);
      }
    } catch (error) {
      if (signal.aborted) return;
      setEvaluationPhase("idle");
      receiptReadFailure(error);
    }
  }

  function openActionRevision(target: string, attemptId: string) {
    const practiceRevision = { account: session.userId, source: actionRunId, attemptId, target, revision: runtime?.revision };
    navigate(`/courses/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(assignmentId)}?actionRunId=${encodeURIComponent(target)}`,
      { state: { ...location.state, practiceRevision } });
  }

  async function freezeSubmission() {
      let payload = response;
      if(linkedWork) {
        if(!canLinkWork || !runtime?.revision || payload?.kind!=="answer")throw Error("请重新打开原课程核对关联作品。");
        payload={...payload,linkedWork:await freezeAnswerWork({
          owner:session.userId,task:{courseId,id:assignmentId},releaseId:runtime.revision,
          inputs:outputScope?linked.submission.inputs:{},...(actionRunId?{actionRunId}:{}),
        },payload.text,linkedWork)};
      }else if(selectedResults){
        if(!caseScope || !activeWork || !courseRevision || !completeCases || actionRunId)
          throw Error("请从当前课程选择指定案例的有效运行。");
        const inputs=linked.submission.inputs;
        const work=await freezeWork(caseScope.task,activeWork,{
          owner:session.userId,deliveryId:caseScope.id,releaseId:caseScope.releaseId,courseRevision,runs:rows,inputs,fields:sharedFields,
        });
        const bindings=await submissionRun(rows,work,inputs);
        const resultArtifact=await selectedSubmission(work,{owner:session.userId,task:caseScope.task,releaseId:courseRevision,inputs,bindings});
        const runId=resultArtifact.caseResults[resultArtifact.caseResults.length-1].runId;
        payload={kind:"workflow",runId,resultArtifact};
      }else if(definitionOnly && localCases && activeWork && workflowTemplateId && courseRevision){
        const work=await freezeWork(localCases.task,activeWork,{owner:session.userId,runs:[],
          deliveryId:localCases.id,releaseId:courseRevision,inputs:linked.submission.inputs});
        payload=await definitionSubmission(work,session.userId,localCases.task,linked.submission.inputs,courseRevision,actionRunId);
      }
      if (!payload) throw new Error("请填写备注或链接。");
      if (!selectedResults && browserWorkflow && payload.kind === "workflow" && workflowRun?.compileFingerprint === "langgraph-browser") {
        const snapshot = await workflowApiV2.runSnapshot(workflowRun.runId);
        const templateId = workflowRun.launchContext?.workflowTemplateId;
        if (!templateId || workflowRun.status !== "success") throw new Error("请先完成一次本机工作流运行。");
        if (versionedRuns && (!courseRevision || workflowRun.launchContext?.courseRevision !== courseRevision ||
            workflowRun.launchContext.actionRunId !== actionRunId)) throw new Error("请从当前课程版本重新运行。");
        const definition = snapshot.definition;
        const references = versionedRuns && definitionHasFixedReferences(definition)
          ? await workflowApiV2.runReferences(workflowRun.runId) : undefined;
        if (references && (!references.available || !references.targets.length ||
          references.root?.workflowId !== definition.workflowId || references.root.revision !== definition.revision))
          throw Error("该次运行缺少固定版本子流程，请重新运行后再提交。");
        if(caseScope && caseResults){
          await verifyCaseHistory(browserApi(),caseScope.task,{
            courseRevision,releaseId:caseScope.releaseId,outputInputs:linked.inputs,
          },{definition,references:references?.targets.map(item=>item.definition)??[]},rows);
        }
        payload = { ...payload, browserArtifact: { workflowId: definition.workflowId, templateId, name: definition.name,
          ...(references ? {references: references.targets} : {}),
          ...(caseResults ? {caseResults} : {}),
          ...(versionedRuns ? {courseRevision, ...(actionRunId ? {actionRunId} : {})} : {}),
          revision: definition.revision, definition, output: proofOnly ? null : workflowRun.output ?? null } };
      }
      assertSubmissionSafe(payload);
      return structuredClone({payload,inputs:outputScope?linked.submission.inputs:undefined});
  }

  async function previewSubmission(trigger?:HTMLButtonElement){
    if(busy || !ready || requestedAttemptId)return;
    setBusy(true);setError("");setFrozen(undefined);
    try {
      if(outputScope)await linked.submission.verify(definitionOnly?activeWork:workflowRun?.workflowId);
      const next=await freezeSubmission();
      setFrozen(next);
      if(trigger)setSubmitTrigger(trigger);
      else setPreviewOpen(true);
    } catch(error) {
      setError(error instanceof Error?error.message:"无法核对提交内容，请重试。");
    } finally {setBusy(false);}
  }

  async function submit() {
    if (requestedAttemptId || submitting || !ready) return;
    setBusy(true); setError("");
    try {
      if (!browserFirstRelease || actionRunId || practiceState?.unverifiedStart) await ensurePracticeStarted();
      const current=await freezeSubmission();
      if(!frozen)throw Error("请先查看并确认提交内容。");
      assertPreviewUnchanged(frozen,current);
      const {payload,inputs}=frozen;
      if (caseResults || selectedResults) {
        for (const item of submittedMatches) await checkFileCopies(item.row.input,payload);
      } else if (workflowRun) await checkFileCopies(workflowRun.inputReuse, payload);
      const submissionEvaluator = browserAI || linkedWork || payload.kind === "workflow" ? "teacher" : evaluator;
      const execution=payload.kind==="workflow" && payload.resultArtifact
        ? await submissionRun(rows,payload.resultArtifact,inputs??{})
        : !definitionOnly && matchingRun && inputs && Object.keys(inputs).length
        ? await Promise.all(matches.map(({row})=>bindRun(row,inputs))) : undefined;
      if (!liveEditor.current) return;
      const submitted=await submitPractice({
        owner:session.userId,course:courseId,task:assignmentId,revision:runtime?.revision,
        action:actionRunId,previous:attemptHistory[0]?.attemptId,
      },{payload,inputs,execution,submissionEvaluator},key=>liveEditor.current ? applicationServices.learnerStateService.submitAssignment(
        courseId,assignmentId,payload,key,actionRunId,true,submissionEvaluator,assistantSessionId,inputs,execution,displayed
      ) : Promise.reject(new Error("课程已切换，请重新打开任务。")));
      if (!liveEditor.current) return;
      if (submitted.historyOnly) {
        navigate(practiceDestination({kind:"platform",courseId,assignmentId,actionRunId,
          attemptId:submitted.attemptId,resultId:submitted.resultId}));
        return;
      }
      onSubmitted?.(submitted.attemptId);
      const nextAttemptNumber = submitted.attemptNumber;
      setLatestAttemptNumber(nextAttemptNumber);
      setAttemptHistory((current) => [{
        attemptId: submitted.attemptId, attemptNumber: nextAttemptNumber, submittedAt: submitted.submittedAt, withdrawn: false,
        resultId: submitted.resultId, outcome: submitted.outcome,
        ...(submitted.evaluatorKind ? { evaluatorKind: submitted.evaluatorKind } : {})
      }, ...current.filter((item) => item.attemptId !== submitted.attemptId)]);
      const beginEvaluation = submitted.duplicate === false && submissionEvaluator === "ai" &&
        submitted.outcome === "pending" && submitted.evaluatorKind === "ai";
      const loaded: LoadedResult = {
        ...submitted,
        attemptNumber: nextAttemptNumber,
        accepted: submitted.accepted,
        feedback: submitted.feedback,
        evaluatorKind: submitted.evaluatorKind,
        evaluatedAt: submitted.evaluatedAt,
        response: submitted.response ?? payload,
        attachments: [],
      };
      if (submitted.duplicate && submitted.outcome === "pending" && submitted.evaluatorKind === "ai") {
        const receipt = await applicationServices.learnerStateService
          .getAssignmentResult(courseId, assignmentId, actionRunId, submitted.attemptId).catch(() => null);
        if (!liveEditor.current) return;
        if (receipt?.result?.attemptId === submitted.attemptId) Object.assign(loaded, receipt.result);
      }
      showSavedResult(loaded, beginEvaluation);
      setRevisionBase(null);
      setEditingAttemptNumber(undefined);
      setSubmitTrigger(null);
      await refreshLearnerState(session.userId).catch(() => undefined);
      if (liveEditor.current && beginEvaluation) await runEvaluation(submitted.attemptId);
    } catch (submitError) {
      recordConflict(submitError);
      setError(submitError instanceof Error ? submitError.message : "提交失败，未确认保存结果。请检查网络后重试。");
    } finally { setBusy(false); }
  }

  async function withdrawSubmission(attemptId: string) {
    if (withdrawingAttemptId) return;
    evaluationRead.current?.abort();
    if(evaluationPhase==="checking")setEvaluationPhase("idle");
    setWithdrawingAttemptId(attemptId); setError("");
    try {
      await applicationServices.learnerStateService.withdrawAssignmentAttempt(courseId, assignmentId, attemptId, "panel");
      const loaded = await applicationServices.learnerStateService.getAssignmentResult(courseId, assignmentId, actionRunId, requestedAttemptId);
      const historyItems = loaded.history ?? [];
      applyOwnedHistory(loaded);
      showSavedResult(loaded.result ?? null);
      const historyNumber = historyItems.reduce((maximum, item) => Math.max(maximum, item.attemptNumber), 0);
      setLatestAttemptNumber(loaded.result?.attemptNumber ?? (historyNumber || undefined));
      if (!loaded.result) setNextStep(null);
      await refreshLearnerState(session.userId).catch(() => undefined);
    } catch (withdrawError) {
      setError(withdrawError instanceof Error ? withdrawError.message : "这次提交暂时无法撤回，请稍后重试。");
    } finally {
      setWithdrawingAttemptId(null);
      setWithdrawCandidateId(null);
    }
  }

  async function practiceAgain(confirmed?: typeof repeatSwitch) {
    const previous = result;
    if (requestedAttemptId || !previous || startingRevision || conflict) return;
    window.dispatchEvent(new Event("eduflow:learner-action-start"));
    const previousEvaluator: PracticeEvaluator = previous.feedback?.evaluator === "ai" ? "ai" : "teacher";
    setStartingRevision(true); setError("");
    try {
      if (actionRunId) {
        setBusy(true);
        const scope = JSON.stringify([displayed, courseId, assignmentId, actionRunId, previous.attemptId]);
        let intent = confirmed ?? repeatRequest.current;
        if (intent && intent.scope !== scope) throw new Error("任务已变更，请重新打开要补交的记录。");
        if (!intent) {
          const history = await apiRequest<ActionData>(
            `/api/edge-actions?courseId=${encodeURIComponent(courseId)}`);
          if (!liveEditor.current) return;
          const old = history.runs.find(run => run.id === actionRunId && run.status === "completed"
            && run.user_id === session.userId && run.course_id === courseId && run.assignment_id === assignmentId);
          if (!old || old.assignment_attempt_id !== previous.attemptId)
            throw new Error("无法核对本次行动的原提交，请重新打开记录。");
          const routeVersionId = history.routeVersionId;
          if (!routeVersionId || !history.repeatableActionIds?.includes(old.action_id))
            throw new Error("当前路线无法补交这项实践，请先核对路线和任务。");
          const active = history.runs.find(run => run.edge_id === old.edge_id && (run.node_id ?? null) === (old.node_id ?? null)
            && (run.status === "selected" || run.status === "in_progress"));
          const canResume = active && active.action_id === old.action_id && active.assignment_id === assignmentId
            && history.continuableRunIds?.includes(active.id);
          if (active?.action_id === old.action_id) {
            if (active.execution_snapshot.repeatedFromRunId !== old.id)
              throw new Error("这项行动已有另一次实践，请从行动记录继续原来的实践。");
            if (!canResume) throw new Error("上次实践暂时无法继续，请重新核对原路线和任务。");
            openActionRevision(active.id, previous.attemptId);
            return;
          }
          if (active && !active.updated_at) throw new Error("无法核对进行中的行动，请刷新后再试。");
          const body = JSON.stringify({ action:"select", ...displayed, courseId, actionId:old.action_id,
            expectedAssignmentId:assignmentId, selectionKey:crypto.randomUUID(), repeatRunId:old.id,
            expectedActiveRunId:active?.id, expectedActiveStatus:active?.status, expectedActiveAt:active?.updated_at, routeVersionId });
          intent = {scope, body};
          if (active) {
            setRepeatSwitch({ ...intent, title:active.execution_snapshot.action.title });
            return;
          }
        }
        // A lost response must retry the exact selection and confirmed run.
        repeatRequest.current = intent;
        setRepeatSwitch(null);
        const next = await apiRequest<{ run: ActionRun }>("/api/edge-actions", { method:"POST", body:intent.body });
        if (!liveEditor.current) return;
        repeatRequest.current = null;
        if (next.run.assignment_id !== assignmentId || next.run.course_id !== courseId || next.run.user_id !== session.userId
          || next.run.execution_snapshot.repeatedFromRunId !== actionRunId
          || (next.run.status !== "selected" && next.run.status !== "in_progress"))
          throw new Error("上次选择已结束，请重新核对此次行动。");
        openActionRevision(next.run.id, previous.attemptId);
        return;
      }
      await applicationServices.learnerStateService.startAssignment(courseId, assignmentId, undefined, true, previous.attemptId, displayed);
      if (!liveEditor.current) return;
      startPromiseRef.current = Promise.resolve();
      const nextDraft = draftFromPracticeResult(previous.response, previous.attachments);
      setDraft(nextDraft);
      setRevisionBase(previous);
      setEditingAttemptNumber((previous.attemptNumber ?? latestAttemptNumber ?? 1) + 1);
      setEvaluator(previousEvaluator);
      setResult(null); setResultError(""); setSubmitTrigger(null); setPreviewOpen(false);
      setEvaluationPhase("idle"); setEvaluationError(""); setEvaluationElapsed(0); setNextStep(null);
    } catch (againError) {
      if (againError instanceof ApiRequestError && againError.status >= 400 && againError.status < 500)
        repeatRequest.current = null;
      recordConflict(againError);
      setError(againError instanceof Error ? againError.message : "再次实践暂未启动，请重试。");
    } finally {
      setStartingRevision(false); setBusy(false);
    }
  }

  const checklistDraft = result ? draftFromPracticeResult(result.response, result.attachments) : draft;
  const submittedWorkflow = result?.response.kind === "workflow" ? result.response.workflowSnapshot : undefined;
  const checklist = compatibility === "workflow" ? [{
    id: "work" as const, label: "工作流冻结版本", required: true,
    done: Boolean((workflowRun && completeCases) || result?.response.kind === "workflow" ||
      (definitionOnly && frozen?.payload.kind==="workflow" && frozen.payload.browserArtifact?.delivery==="definition")),
    detail: submittedWorkflow ? `已提交 v${submittedWorkflow.revision}` : definitionOnly ? "提交已保存的工作流和固定子流程" : caseScope?.task.submissionMode==="proofs" ? "逐案例核对运行证明和版本摘要" : selectedResults ? "逐案例核对结果和来源版本" : workflowRun ? `已选择 v${workflowRun.revision} · ${workflowRunSummary(workflowRun, 80)}` : "选择本作业的一次已完成运行",
  }] : practiceChecklist(checklistDraft);
  const checklistCounts = practiceChecklistCounts(checklist);
  const savedLabel = savedAt.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });


  const placement=assignment.pointPlacement;
  const pointTitle=placement ? nodeTitle.get(placement.nodeId) : undefined;
  const eligibilityReason=placement && !pointTitle && runtime.course.lifecycle==="published"
    ? "任务关联的学习点不可用，请联系教师修复。"
    : eligibility?.reason;
  // A blocked legacy link can still show the brief and previous attempts.
  // Optionality, ownership and lack of a class are not submission permissions.
  const prerequisitesOnly = !actionRunId && !result && !requestedAttemptId && blocked;
  const requirements = <div className="ef-practice-requirements">
    <ObjectShellSection icon={<FileText size={15} />} title="要求" description={placement ? "仅实践 · 不考核知识掌握" : `${coverages.length} 个关联学习点`} actions={!prerequisitesOnly && <Pill tone={checklistCounts.attached === checklistCounts.total ? "ok" : "quiet"}>{checklistCounts.attached} / {checklistCounts.total} 已提供</Pill>}>
      <p className="ef-practice-goal">{brief.description}</p>
      {!prerequisitesOnly && <div className="ef-practice-deliverables" aria-label="交付物检查清单">
        {checklist.map((item) => <div key={item.id} className={`ef-practice-deliverable ${item.done ? "is-done" : ""} ${item.required ? "" : "is-optional"}`}>
          <span className="ef-practice-deliverable-check" aria-hidden="true">{item.done ? <Check size={12} /> : null}</span>
          <span className="ef-practice-deliverable-copy"><b>{item.label}</b><small>{item.detail}</small></span>
          <span className="ef-practice-deliverable-state">{item.done ? "已提供" : item.required ? compatibility === "workflow" ? "必需" : "至少一项" : "可选"}</span>
        </div>)}
      </div>}
      {brief.requirements.length ? <details className="ef-practice-req-more"><summary>任务要求 · {brief.requirements.length} 条</summary><ul>{brief.requirements.map((item) => <li key={item}>{item}</li>)}</ul></details> : null}
      <div className="ef-practice-score-line"><span>验收标准 {displayAcceptanceCriteria.length || 1} 项</span>{learnerExpectedOutput ? <><span aria-hidden="true">·</span><span>预期输出 {learnerExpectedOutput}</span></> : null}</div>
    </ObjectShellSection>
    <details className="ef-practice-details" open={detailsOpen} onToggle={(event) => setDetailsOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary><ChevronDown size={14} aria-hidden="true" />详情</summary>
      {!prerequisitesOnly && <p>{browserAI ? "这次提交由老师审查。" : aiAvailable ? "可交给老师验收，也可交给 AI 评估者逐条核对；两种结果的效力相同。" : "本次实践任务由老师验收；当前提交类型或验收标准不支持 AI 评估者。"}</p>}
      {chapter ? <p>课程章节：{chapter.title}</p> : null}
      <dl className="ef-practice-facts">
        {learnerExpectedOutput ? <div><dt>预期输出</dt><dd>{learnerExpectedOutput}</dd></div> : null}
        <div><dt>验收标准</dt><dd>{displayAcceptanceCriteria.join("；") || "由评估者依据任务要求评价"}</dd></div>
        <div><dt>{placement ? "所在学习点" : "关联学习点"}</dt><dd>{placement ? pointTitle ?? "不可用" : coverages.map((coverage) => nodeTitle.get(coverage.nodeId) ?? coverage.nodeId).join("、") || "无"}</dd></div>
      </dl>
    </details>
  </div>;

  const evaluatorSection = (surface: "confirmation" | "inspector") => <fieldset className="ef-practice-evaluator">
    <legend>提交给</legend>
    {evaluatorOptions.filter((option) => option.id === "teacher" || aiAvailable).map((option) => <label key={option.id} className={`ef-practice-evaluator-option ${evaluator === option.id ? "is-selected" : ""}`}>
      <input type="radio" name={evaluatorGroupId + "-" + surface} value={option.id} checked={evaluator === option.id} onChange={() => setEvaluator(option.id)} />
      <span className="ef-practice-radio" aria-hidden="true" />
      <span className="ef-practice-evaluator-copy"><strong>{option.label}</strong><small>{option.detail}</small></span>
    </label>)}
    {!aiAvailable ? <p className="ef-practice-note">本次提交由老师按任务要求评审。</p> : null}
  </fieldset>;

  const artifact=frozen?.payload.kind==="workflow"?frozen.payload.browserArtifact:undefined;
  const submissionItems = <><ul className="ef-practice-submission-list">
    {workflowRun && !selectedResults ? <li><GitBranch size={15} aria-hidden="true"/><span><strong>工作流 v{workflowRun.revision}</strong><small>{formatTime(workflowRun.finishedAt ?? workflowRun.createdAt)}{!proofOnly && " · "+workflowRunSummary(workflowRun, 160)}</small></span><Pill tone="quiet">冻结版本</Pill></li> : null}
    {workflowRun && !selectedResults && !artifact?.caseResults && !proofOnly && <li><details><summary>教师可见的运行结果</summary><pre>{JSON.stringify(workflowRun.output ?? null, null, 2)}</pre></details></li>}
    {linkedWork ? <li><GitBranch size={15} aria-hidden="true" /><span><strong>作品 · {linkedWork.name}</strong><small>{linkedVersionLabel}</small></span><Pill tone="quiet">已选</Pill></li> : null}
    {!definitionOnly && !selectedResults && draft.link.trim() ? <li><Link2 size={15} aria-hidden="true" /><span><strong>{draft.link.trim()}</strong><small>外部链接会随这次尝试一起保存</small></span><Pill tone="quiet">已附</Pill></li> : null}
    {!definitionOnly && !selectedResults && draft.note.trim() ? <li><FileText size={15} aria-hidden="true" /><span><strong>备注</strong><small>{draft.note.trim()}</small></span><Pill tone="quiet">已附</Pill></li> : null}
  </ul>
    {frozen?.payload.kind==="answer" && <LinkedWorkDetails work={frozen.payload.linkedWork} preview/>}
    {artifact && <section>
      <h3>{artifact.name} · v{artifact.revision} · {artifact.references?.length??0} 个固定子流程</h3>
      <p>教师将看到流程定义、脚本、提示词、固定参数{definitionOnly ? "和固定版本子流程。个人连接、运行输入、结果和日志留在本机" : proofOnly ? "和运行证明，不会看到运行结果" : "和选定的运行结果"}。请检查是否含私人信息。</p>
      {[artifact,...artifact.references??[]].map(item=><details key={JSON.stringify([item.workflowId,item.revision])}>
        <summary>{item.name} · v{item.revision} · 定义及所需资源</summary>
        {Array.isArray(item.definition.nodes) && item.definition.nodes.map(node=>
          node.type==="core.llm" || node.type==="core.tool" ? <p key={node.id}>{node.label} · {node.type==="core.llm"?"模型":"工具"}</p> : null)}
        <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(item.definition,null,2)}</pre>
      </details>)}
      <SubmittedCases cases={assignment.classPractice?.cases} rows={artifact?.caseResults}/>
    </section>}
    {frozen?.payload.kind==="workflow" && frozen.payload.resultArtifact && <SelectedResults receipt={frozen.payload.resultArtifact}/>}
    <SelectedInputs task={outputScope?.task} sources={runtime?.assignments} selected={linked.submission.selected} definitionOnly={definitionOnly || selectedResults}/>
  </>;

  const confirmOverlay = <PracticeConfirmDialog titleId="practice-confirm-title" kicker="提交确认 · 本次尝试" title="确认提交这次实践任务？" description="以下内容会随这次尝试一起提交，提交后不可修改；如果交错了，可以在提交记录里撤回。" cancelLabel="返回修改" confirmLabel="确认提交" confirmIcon={<Send size={15} />} busy={busy} confirmDisabled={!ready || !frozen} onCancel={cancelSubmit} onConfirm={() => void submit()}>
    {submissionItems}
    <p className="ef-practice-warning" role="note"><AlertTriangle size={15} aria-hidden="true" />提交内容会保存为只读记录；交错了可以撤回这次提交，再重新提交。</p>
    {evaluatorSection("confirmation")}
    {error ? <p className="ef-practice-error" role="alert">{error}</p> : null}
  </PracticeConfirmDialog>;

  const repeatOverlay = repeatSwitch ? <PracticeConfirmDialog titleId="practice-repeat-title" kicker="补交实践"
    title="切换到当前路线的实践？" description={`此位置的“${repeatSwitch.title}”将停止，原记录保留。确认后可补交“${assignment.title}”。`}
    cancelLabel="保留原行动" confirmLabel="确认切换" busy={startingRevision}
    onCancel={() => setRepeatSwitch(null)} onConfirm={() => void practiceAgain(repeatSwitch)} /> : null;
  const withdrawAttempt = attemptHistory.find((attempt) => attempt.attemptId === withdrawCandidateId);
  const withdrawConfirmation = practiceWithdrawConfirmation(withdrawAttempt?.attemptNumber);
  const withdrawOverlay = withdrawCandidateId ? <PracticeConfirmDialog titleId="practice-withdraw-title" kicker={withdrawConfirmation.kicker} title={withdrawConfirmation.title} description={withdrawConfirmation.description} cancelLabel="保留提交" confirmLabel="确认撤回" busy={withdrawingAttemptId === withdrawCandidateId} onCancel={() => setWithdrawCandidateId(null)} onConfirm={() => void withdrawSubmission(withdrawCandidateId)} /> : null;

  const workPickerOverlay = <AnswerWorkPicker key={draftKey} title={assignment.title}
    close={()=>setWorkPicker(false)} choose={pickWork}/>;

  const previewOverlay = <div className="ef-practice-confirm ef-practice-overlay-card" role="dialog" aria-modal="true" aria-labelledby="practice-preview-title">
    <div className="ef-practice-confirm-head">
      <span className="ef-practice-overlay-kicker">查看 · 本次提交</span>
      <h3 id="practice-preview-title">本次提交内容</h3>
      <p>只读查看；确认提交后这些内容会保存为只读记录。</p>
    </div>
    {submissionItems}
    <div className="ef-practice-overlay-actions">
      <Button variant="secondary" onClick={() => setPreviewOpen(false)}>返回修改</Button>
    </div>
  </div>;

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
      disabled={!operations.canRun || busy} verify={hasOutputs ? linked.verify : ensurePracticeStarted} select={(run,row)=>chooseRuns(prev=>addCaseSelection(prev,{key:scopeKey,run,row},
        caseScope.task.minimumRuns>caseScope.task.cases.length))}/>}
    {selectedResults && caseScope && <ResultChoices task={caseScope.task} runs={rows} selected={sharedFields}
      change={fields=>setSharing({scope:fieldScope,fields})}/>}
    {!!operations.receipt.missing.length && <p>提交前请选择必需的上游成果。</p>}
    {!!operations.run.missing.length && !operations.receipt.missing.length && <p>运行前需选用成果，提交定义无需案例输入。</p>}
  </section> : null;

  const noteField = <Textarea label="提交备注" placeholder={isInstruction ? "写下你的完成过程、关键状态和验证结果…" : "写下复现命令、结果与边界，或说明平台不能执行的部分…"} value={draft.note} onChange={(event) => updateNote(event.target.value)} rows={isInstruction ? 5 : 3} />;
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
  const draftHint = <p className="ef-practice-note"><Lock size={13} aria-hidden="true" />{canLinkWork ? "备注、链接或关联作品至少提供一项。" : "请填写备注或链接。"}草稿会自动保存在当前浏览器；正式提交后才会成为可审查的记录。</p>;

  const draftSection = <ObjectShellSection icon={<PenLine size={15} />} title="我的提交草稿" description="只有你可见" actions={<Pill tone="quiet">草稿</Pill>}>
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

  const revisionFeedback = revisionBase?.feedback;
  const revisionCriteria = assignmentReviewCriteria(revisionFeedback);
  const revisionFailedCount = revisionCriteria.filter((criterion) => !criterion.passed).length;
  const revisionView = revisionBase && revisionCriteria.length ? <ObjectShellSection icon={<FileText size={15} />} title="上次评价" description={revisionFailedCount ? `${revisionFailedCount} 项需要修改` : "已通过"}>
    <details className="ef-practice-previous" open={revisionFailedCount > 0}>
      <summary>{revisionFailedCount ? "展开 / 收起上次未通过项与原因" : "查看上次评价"}</summary>
      <div className="ef-practice-criteria">
        {[...revisionCriteria].sort((left, right) => Number(left.passed) - Number(right.passed)).map((criterion) => <article key={criterion.index} className={`ef-practice-criterion ${criterion.passed ? "is-pass" : "is-fail"}`}>
          <header>
            <span className="ef-practice-criterion-state"><span aria-hidden="true">{criterion.passed ? <Check size={12} /> : <AlertTriangle size={12} />}</span>{criterion.passed ? "通过" : "需要修改"}</span>
            <b>{criterion.criterion}</b>
          </header>
          <p>{criterion.reason}</p>
          {criterion.quote ? <blockquote>“{criterion.quote}”</blockquote> : null}
        </article>)}
      </div>
    </details>
  </ObjectShellSection> : revisionBase ? <ObjectShellSection icon={<FileText size={15} />} title="上次评价" description="未通过">
    <p className="ef-practice-feedback">{revisionFeedback?.message || "上次提交未通过，请根据反馈补充后再交。"}</p>
  </ObjectShellSection> : null;

  const requirementsBlock = <details className="ef-practice-requirements-details" open>
    <summary>{prerequisitesOnly ? "任务要求" : <>要求与交付 <span>先看清要交什么，再开始写</span></>}</summary>
    {requirements}
  </details>;
  const total=historySummary.totalSubmissions+earlierCounts.total;
  const withdrawnCount=historySummary.withdrawnSubmissions+earlierCounts.withdrawn;
  const historyDescription = `${total} 次提交 · ${withdrawnCount} 次已撤回 · ${total-withdrawnCount} 次未撤回`;
  const historySection = attemptHistory.length ? <ObjectShellSection icon={<Clock size={15} />} title="提交记录" description={historyDescription}>
    <ul className="ef-practice-attempt-history">
      {attemptHistory.map((attempt) => {
        const withdrawn = !practiceLifecycle().canWithdraw(attempt);
        return <li key={attempt.attemptId} className={withdrawn ? "is-withdrawn" : ""}>
          <span className="ef-practice-attempt-number">第 {attempt.attemptNumber} 次</span>
          <span className="ef-practice-attempt-meta">{formatTime(attempt.submittedAt)}{withdrawn ? ` · 已撤回 · ${attempt.withdrawalSource === "assistant" ? "对话撤回" : "面板撤回"}` : attempt.outcome === "passed" ? " · 已通过" : attempt.outcome === "failed" ? " · 需要修改" : attempt.outcome === "pending" ? " · 待评价" : ""}</span>
          {requestedAttemptId!==attempt.attemptId && <button type="button" onClick={()=>{
            navigate(practiceDestination({kind:"platform",courseId,assignmentId,attemptId:attempt.attemptId,actionRunId}));
          }}>查看提交</button>}
          {withdrawn
            ? <Pill tone="quiet">已撤回</Pill>
            : <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" disabled={Boolean(withdrawingAttemptId)} onClick={() => setWithdrawCandidateId(attempt.attemptId)}>{withdrawingAttemptId === attempt.attemptId ? "撤回中…" : "撤回"}</button>}
        </li>;
      })}
    </ul>
    <p className="ef-practice-note">撤回后这次提交会保留在记录里，但不再计入完成、评价或掌握度。</p>
  </ObjectShellSection> : null;

  const showDraft = !prerequisitesOnly || draft !== emptyDraft || earlier.length > 0 ||
    revisionBase || conflict || error || storageError;
  const draftBody = <div className="ef-practice-draft">
    {eligibilityNotice}
    {historySection}
    {outputPanel}
    {repeatNotice && <p role="status" className="ef-practice-note">{repeatNotice}</p>}
    {revisionView}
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
      <p>{submissionSummary(assignment.classPractice)}</p>
      {courseRevision && activeWork ? <DefinitionWorkspace owner={session.userId} workflowId={activeWork}
        disabled={!operations.canPrepareSubmit || busy} report={setError} open={ensurePracticeStarted}/>
        : <p role="alert">当前入口未读取到可提交的作品版本，请重新打开课程。</p>}
    </> : <>
    {!browserWorkflow && <p role="status">{cloudWorkflowDisabledMessage}</p>}
    {selectedResults && assignment.classPractice?<p>{submissionSummary(assignment.classPractice)}</p>
      : browserWorkflow && <p>运行完成后，选择本作业的运行并提交对应版本，由老师验收。</p>}
    {scopedCases ? null : workflowTemplateId ? <Button variant={workflowRun ? "secondary" : "primary"} icon={<ArrowRight size={16} aria-hidden="true" />} disabled={!eligibility?.canStart} onClick={() => navigate(workflowLaunchUrl({ courseId, assignmentId, workflowTemplateId }, actionRunId))}>进入工作流画布</Button> : <p className="ef-practice-error">该实践任务尚未配置可用的工作流模板。</p>}
    {workflowTemplateId && eligibility?.canStart ? <section className="ef-practice-workflow-runs" aria-label="可提交的工作流运行">
      {!scopedCases && workflowRunList === "loading" ? <p role="status">正在读取本作业的运行…</p> : null}
      {!scopedCases && workflowRunList === "failed" ? <p role="alert">运行记录暂时无法读取。<button type="button" onClick={() => setWorkflowRunRefresh(current => current + 1)}>重新读取</button></p> : null}
      {!scopedCases && workflowRunList === "ready" && !workflowRuns.length ? <p>本作业暂无已完成的运行。</p> : null}
      {!scopedCases && workflowRuns.length ? <label>提交哪一次运行
        <select aria-label="提交哪一次运行" value={workflowRun?.runId ?? ""} onChange={event => setSelectedWorkflowRunId(event.target.value)}>
          {!workflowRun ? <option value="">请选择已完成的运行</option> : null}
          {workflowRuns.map(candidate => <option key={candidate.runId} value={candidate.runId}>v{candidate.revision} · {formatTime(candidate.finishedAt ?? candidate.createdAt)} · {workflowRunSummary(candidate, 80)}</option>)}
        </select>
      </label> : null}
      {!scopedCases && workflowRunList === "ready" && requestedWorkflowRunId && !workflowRuns.some(candidate => candidate.runId === requestedWorkflowRunId) ? <p role="status">带回的运行与当前任务或课程版本不匹配。历史记录保留，请重新运行或选择当前版本的记录。</p> : null}
    </section> : null}
    </>}
    {workflowRun && !selectedResults ? <section aria-label="实验报告与逐题记录">
      <h3>实验报告与逐题记录</h3>
      <p>教师可以查看工作流定义和{proofOnly ? "运行证明，运行结果和文件留在本机" : "你选择提交的结果，文件留在本机"}。</p>
    </section> : error && <p className="ef-practice-error" role="alert">{error}</p>}
  </div>;

  const feedback: AssignmentFeedback | undefined = result?.feedback;
  const resultEvaluator = result?.evaluatorKind ?? feedback?.evaluatorKind ?? feedback?.evaluator;
  const criteria = assignmentReviewCriteria(feedback);
  const passedCriteria = criteria.filter((criterion) => criterion.passed).length;
  const evaluationStatus = evaluationPhase === "failed" || evaluationPhase === "handed_off" ? evaluationPhase :
    evaluationPhase === "checking" || (evaluationPhase === "evaluating" && result?.evaluation?.status !== "running")
      ? undefined : result?.evaluation?.status;
  const resultView = result ? practiceOutcomeView({
    outcome: result.outcome,
    accepted: result.accepted,
    feedbackCode: feedback?.code,
    feedbackMessage: feedback?.message,
    evaluator: resultEvaluator,
    evaluationStatus
  }) : null;
  const evaluationFailed = resultView?.tone === "unavailable";
  const evaluationHandedOff = resultView?.tone === "handed_off";
  const evaluationRunning = resultView?.tone === "evaluating";
  const awaitingEvaluation = resultView?.tone === "pending" && result?.evaluatorKind === "ai" && evaluationStatus === "not_started";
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
  function goToNextStep() {
    if (!nextStep) return;
    if (size === "panel" && onOpenNextStep) { onOpenNextStep(nextStep); return; }
    const origin = { returnTo: location.pathname + location.search + location.hash, returnState: location.state };
    if (nextStep.resourceKind === "assignment" && nextStep.resourceId) {
      navigate(nextStep.advice?practiceAddressPath(courseId,nextStep.resourceId,nextStep.advice):
        practiceDestination({kind:"platform",courseId,assignmentId:nextStep.resourceId,
          revision:issuedPosition?.edition ?? requestedRevision}), { state: origin });
      return;
    }
    if (nextStep.nodeId && nextStep.microPathId) {
      const micro = applicationServices.microLearningRepository.getPath(nextStep.nodeId,
        { courseId, mode: "learn", pathId: nextStep.microPathId });
      if (micro) {
        const target = createMicroLearningNavigation(nextStep.nodeId, {
          courseId, pathId: micro.id, revision: micro.revision, returnTo: origin.returnTo
        });
        navigate(target.to, { state: { ...target.state, returnState: origin.returnState } });
        return;
      }
    }
    returnToLearning();
  }
  function revealSubmission() {
    setSubmittedOpen(true);
    window.requestAnimationFrame(() => snapshotRef.current?.scrollIntoView({
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center",
    }));
  }
  const attemptNumber = result?.attemptNumber ?? editingAttemptNumber ?? ((latestAttemptNumber ?? 0) + 1);
  const evaluatedLabel = result?.outcome === "pending" ? resultView?.label
    : result?.evaluatedAt ? new Date(result.evaluatedAt).toLocaleString("zh-CN") : undefined;
  const evaluatorLabel = evaluationHandedOff ? "教师" : practiceEvaluatorLabel(feedback, result?.evaluatorKind);

  const resultBody = result && resultView ? <div className="ef-practice-result">
    {readError==="retry" && <p className="ef-practice-error" role="alert">暂时无法更新提交，当前显示上次读取的结果。
      <Button size="32" variant="secondary" disabled={paused} onClick={retryReceipt}>重新读取</Button></p>}
    <div className={`ef-practice-result-hero tone-${resultView.tone}`}>
      <span className="ef-practice-result-icon" aria-hidden="true">
        {evaluationRunning ? <LoaderCircle size={24} className="ef-practice-spin" /> : resultView.tone === "accepted" ? <Check size={24} /> : resultView.tone === "handed_off" ? <Clock size={22} /> : <AlertTriangle size={22} />}
      </span>
      <div className="ef-practice-result-copy">
        <div className="ef-practice-result-tags">
          <Pill tone={resultView.tone === "accepted" ? "ok" : resultView.tone === "revision" || resultView.tone === "unavailable" ? "warn" : "quiet"} dot>{resultView.label}</Pill>
          <span className="ef-practice-result-source">{evaluatorLabel}</span>
        </div>
        <div className="ef-practice-result-meta">{evaluatedLabel && result.outcome !== "pending" ? <><span>{evaluatedLabel}</span><span aria-hidden="true">·</span></> : null}<span>第 {attemptNumber} 次提交{result?.attemptId===attemptHistory.find(item=>!item.withdrawn)?.attemptId?" · 最近未撤回":" · 历史评价"}</span></div>
      </div>
    </div>
    {historySection}
    {runtime?.course.courseType === "personal" && result.outcome === "pending" && <PrivateWorkflowReviewer existingOnly key={result.attemptId} attemptId={result.attemptId} />}
    {nextStep ? <ObjectShellSection icon={<ArrowRight size={15} />} title="下一步" description={nextStep.minutes ? `约 ${nextStep.minutes} 分钟` : undefined}>
      <div className="ef-practice-next-step">
        <strong>{nextStep.title}</strong>
        <Button variant="primary" size="32" onClick={goToNextStep}>继续学习<ArrowRight size={14} /></Button>
      </div>
    </ObjectShellSection> : null}
    {evaluationRunning ? <ObjectShellSection icon={<LoaderCircle size={15} className="ef-practice-spin" />} title={resultView.label} description={evaluationElapsed > 0 ? `已等待 ${evaluationElapsed} 秒` : undefined}>
      <div className="ef-practice-evaluation-progress" role="status" aria-live="polite">
        <div className="ef-practice-evaluation-bar" aria-hidden="true"><span /></div>
        <p>{resultView.detail}你可以先离开，回来再查看。</p>
      </div>
    </ObjectShellSection> : null}
    {!browserAI && !requestedAttemptId && !readError && (evaluationFailed || awaitingEvaluation) ? <ObjectShellSection icon={<AlertTriangle size={15} />} title={resultView.label} description="提交已保留">
      <p className="ef-practice-feedback">{evaluationError || (awaitingEvaluation ? "尚未收到评价记录，可以开始评价或改交老师。" : "AI 评估者暂时无法完成评价，本次提交仍然保留。")}</p>
      <div className="ef-practice-result-actions">
        <Button variant="primary" size="32" icon={<RefreshCw size={14} />} loading={busy} onClick={() => void runEvaluation(result!.attemptId)}>{awaitingEvaluation ? "开始 AI 评价" : "重试 AI 评价"}</Button>
        <Button variant="secondary" size="32" icon={<Send size={14} />} loading={busy} onClick={() => void runEvaluation(result!.attemptId, true)}>改交老师</Button>
      </div>
    </ObjectShellSection> : null}
    {evaluationHandedOff ? <ObjectShellSection icon={<Clock size={15} />} title={resultView.label} description="等待老师验收">
      <p className="ef-practice-feedback">这次提交已转给老师，结果会保存在同一条提交里。你可以先离开，回来即可查看。</p>
    </ObjectShellSection> : null}
    {criteria.length ? <ObjectShellSection icon={<FileText size={15} />} title="逐条验收标准" description={`${passedCriteria} / ${criteria.length} 项通过`}>
      <div className="ef-practice-criteria">
        {criteria.map((criterion) => <article key={criterion.index} className={`ef-practice-criterion ${criterion.passed ? "is-pass" : "is-fail"}`}>
          <header>
            <span className="ef-practice-criterion-state"><span aria-hidden="true">{criterion.passed ? <Check size={12} /> : <AlertTriangle size={12} />}</span>{criterion.passed ? "通过" : "需要修改"}</span>
            <b>{criterion.criterion}</b>
          </header>
          <p>{criterion.reason}</p>
          {criterion.quote ? <blockquote>“{criterion.quote}”</blockquote> : null}
          {!criterion.validated ? <small>这条判断的依据未能在提交内容中核对到，按未通过处理。</small> : null}
        </article>)}
      </div>
    </ObjectShellSection> : null}
    {!evaluationRunning && !evaluationFailed && !evaluationHandedOff && !awaitingEvaluation ? <ObjectShellSection icon={<FileText size={15} />} title="反馈" description={evaluatedLabel}>
      <p className="ef-practice-feedback">{resultView.detail}</p>
    </ObjectShellSection> : null}
    <div ref={snapshotRef}>
      <SubmissionSnapshot result={result} attemptNumber={attemptNumber} submittedOpen={submittedOpen} evaluatorLabel={evaluatorLabel} evaluatedLabel={evaluatedLabel}/>
    </div>
    {resultError ? <p className="ef-practice-error" role="alert">{resultError}</p> : null}
    {error ? <p className="ef-practice-error" role="alert">{error}</p> : null}
  </div> : null;

  const overlay = workPicker ? workPickerOverlay : confirming ? confirmOverlay : withdrawOverlay ?? repeatOverlay ?? (previewOpen ? previewOverlay : undefined);

  let body: ReactNode;
  if(requestedAttemptId && !result)body=resultLoaded ?
    <p role="alert">找不到这份提交或已无查看权限。</p>:<PracticeSkeleton/>;
  else switch (viewState) {
    case "disabled": body = disabledBody; break;
    case "workflow":
      body = !resultLoaded ? <PracticeSkeleton /> : prerequisitesOnly
        ? <>{eligibilityNotice}{historySection}{size === "panel" && requirementsBlock}</>
        : workflowBody;
      break;
    case "result": body = resultLoaded ? resultBody : <PracticeSkeleton />; break;
    case "confirm": body = draftBody; break;
    default: body = !resultLoaded || loadedDraftKey !== draftKey || awaitingRepeat ? <PracticeSkeleton /> : draftBody;
  }

  const panelExpand = size === "panel"
    ? <PanelActions expand={{ kind: "page", href: issuedPosition && !requestedAttemptId ?
      practiceAddressPath(courseId,assignmentId,{edition:issuedPosition.edition,point:issuedPosition.point,chapterId:issuedPosition.chapter,lessonId:issuedPosition.lesson,positionId:issuedPosition.position,direct:true}):
      practiceDestination({kind:"platform",courseId,assignmentId,revision:requestedRevision,attemptId:requestedAttemptId??undefined}) }} />
    : null;
  const footer = (() => {
    if(requestedAttemptId)return <div className="ef-practice-footer"><span>
      {attemptHistory.some(h=>h.attemptId===requestedAttemptId && h.withdrawn)?"已撤回 · 历史记录":"历史提交 · 只读"}
    </span><div>{result&&<Button variant="secondary" size="32" onClick={revealSubmission}>查看提交</Button>}
      <Button variant="primary" size="32" onClick={()=>navigate(practiceDestination({kind:"platform",courseId,assignmentId})+
        (actionRunId?"?actionRunId="+encodeURIComponent(actionRunId):""))}>返回任务</Button></div></div>;
    if (viewState === "disabled") return <div className="ef-practice-footer"><span>只读 · 不会保存</span><div><Button variant="secondary" onClick={onReturn ?? (() => navigate(`/courses/${encodeURIComponent(courseId)}`))}>返回课程</Button></div></div>;
    if (prerequisitesOnly) return <div className="ef-practice-footer"><span>暂不可开始</span>
      <div>{panelExpand}<Button variant="primary" size="32" onClick={returnToLearning}><ArrowLeft size={14} />{returnLabel || "返回课程"}</Button></div>
    </div>;
    if (viewState === "workflow") return <div className="ef-practice-footer"><span>老师验收</span><div><Button variant="secondary" onClick={returnToLearning}>返回课程</Button><Button variant="primary" disabled={!ready || !resultLoaded || Boolean(resultError) || !eligibility?.canStart || submitting} onClick={event => void previewSubmission(event.currentTarget)}>提交冻结版本</Button></div></div>;
    if (viewState === "result") {
      const actions = practiceResultActions(resultView?.tone ?? "pending");
      const resultStatus = `正式结果 · ${resultView?.label ?? "只读"}`;
      return <div className="ef-practice-footer"><span>{resultStatus}</span><div>{panelExpand}<Button variant="secondary" size="32" onClick={() => navigate(`/?object=route&objectCourseId=${encodeURIComponent(courseId)}`)}><ArrowLeft size={14} />回首页看下一步</Button>{actions.showViewSubmission ? <Button variant="secondary" size="32" onClick={revealSubmission} disabled={!result}>查看提交</Button> : null}{actions.showPracticeAgain ? <Button variant="primary" size="32" onClick={() => void practiceAgain()} loading={startingRevision} disabled={busy || !!conflict}>补充后再交<ArrowRight size={14} /></Button> : null}</div></div>;
    }
    return <div className="ef-practice-footer"><span>{blocked && eligibility ? <><AlertTriangle size={13} aria-hidden="true" />{eligibilityReason}</> : <><RotateCcw size={13} aria-hidden="true" />{storageError ? "本机保存异常" : draft === restoredDraft ? "本机草稿" : "自动保存于 " + savedLabel}</>}</span><div>{panelExpand}<Button variant="secondary" size="32" onClick={() => void previewSubmission()} disabled={!ready || blocked}>查看提交</Button><Button variant="primary" size="32" disabled={!canSubmit || !ready || submitting || blocked || (eligibility ? !eligibility.canStart && !assignmentStatus : false)} onClick={event => void previewSubmission(event.currentTarget)}>提交<ArrowRight size={14} /></Button></div></div>;
  })();

  const withdrawnResult=result&&attemptHistory.some(h=>h.attemptId===result.attemptId&&h.withdrawn);
  const identityStatus = actionRunId && resultLoaded && !actionExecution && !result ? {label:"行动不可继续",tone:"quiet" as const}
    : unverified?{label:"待核对",tone:"warn" as const}
    : !actionRunId && assignmentStatus==="completed" ? {label:"已完成",tone:"ok" as const}
    : withdrawnResult?{label:"已撤回",tone:"quiet" as const}:result?.outcome === "passed" ? { label: "已通过", tone: "ok" as const }
    : result?.outcome === "failed" ? { label: "需要修改", tone: "warn" as const }
    : result?.outcome === "pending" ? { label: "待评价", tone: "warn" as const }
    : actionRunId && assignmentStatus==="completed" ? {label:"行动已提交",tone:"quiet" as const}
    : assignmentStatus === "accepted" || assignmentStatus === "completed" ? { label: "已通过", tone: "ok" as const }
    : assignmentStatus === "needs_revision" ? { label: "需要修改", tone: "warn" as const }
    : assignmentStatus === "submitted" ? { label: "待评价", tone: "warn" as const }
    : assignmentStatus === "started" ? { label: "进行中", tone: "brand" as const }
    : viewState === "disabled" ? { label: "已停用", tone: "danger" as const }
    : { label: "未开始", tone: "quiet" as const };
  const tools = <div className="ef-practice-tools">
    {size === "panel" && returnLabel && <button type="button" className="ef-ui-btn ef-ui-btn--ghost ef-ui-btn--32" onClick={returnToLearning}><ArrowLeft size={15} />{returnLabel}</button>}
    {size === "immersive" ? <button type="button" className="ef-home-icon" onClick={returnToLearning} aria-label="返回学习来源" title="返回学习来源"><ArrowLeft size={15} /></button> : null}
    {onClose ? <button type="button" className="ef-home-icon" onClick={onClose} aria-label="关闭实践任务面板"><X size={15} /></button> : null}
  </div>;

  const kicker = <span>{result?.attemptNumber ? (withdrawnResult?"已撤回 · ":"")+practiceAttemptKicker(result.attemptNumber) :
    actionRunId ? "本次行动 · 实践任务" : "实践任务"}</span>;
  const rule=practiceCriterion(assignment.completionCriterion,practiceState);
  const completion=!actionRunId && !runtime.course.classScoped && runtime.course.courseType!=="personal"
    ? practiceState?.unverifiedStart ? "旧任务是否开始待核对，请重新开始这项实践。" : unverified ? "完成依据待核对，请联系教师确认" : assignmentStatus==="completed" ? "历史完成记录" : completionLabel(rule)
    : undefined;
  const currentPoint=positions.length===1 ? nodeTitle.get(positions[0].id) : undefined;
  const context = <span>{courseTitle}{chapter ? ` · ${chapter.title}` : ""}{currentPoint && " · "+currentPoint} · 约 {assignment.estimatedMinutes ?? 25} 分钟{!prerequisitesOnly && completion && ` · ${completion}`}</span>;

  if (size === "immersive") {
    const centerStage = viewState === "workflow" || viewState === "disabled" || (blocked && viewState === "draft");
    return <main className="ef-practice-page">
      <EduFlowAssistant contextLabel={assignment.title} context={assistantContext}/>
      <ObjectShell size="immersive" className="ef-practice-shell" title={assignment.title} kicker={kicker} context={context} icon={<Wrench size={17} />} badge={<Pill tone={identityStatus.tone} dot>{identityStatus.label}</Pill>} tools={tools} overlay={overlay} stage={<div className={centerStage ? "ef-practice-stage-group is-centered" : "ef-practice-stage-group"}>{body}{resultError ? <p className="ef-practice-error" role="alert">{resultError}</p> : null}</div>} inspector={<>{requirements}{result ? <div className="ef-practice-evaluator-readonly"><span>评估者</span><strong>{evaluatorLabel}</strong></div> : !prerequisitesOnly && evaluatorSection("inspector")}</>} inspectorTitle={prerequisitesOnly ? "任务说明" : "任务与评估"} footer={footer} />
      {createOpen && <CreateAnswerWork close={()=>setCreateOpen(false)} choose={pickWork} fail={setError}/>}
    </main>;
  }

  return <ObjectShell size="panel" className="ef-practice-shell" title={assignment.title} kicker={kicker} context={context} icon={<Wrench size={17} />} badge={<Pill tone={identityStatus.tone} dot>{identityStatus.label}</Pill>} tools={tools} footer={footer} overlay={overlay}>
    {body}
    {resultError ? <p className="ef-practice-error" role="alert">{resultError}</p> : null}
    {createOpen && <CreateAnswerWork close={()=>setCreateOpen(false)} choose={pickWork} fail={setError}/>}
  </ObjectShell>;
}

function evaluationFailureCopy(errorCode?: string) {
  return errorCode === "model_output_invalid"
    ? "AI 评价结果未通过校验，本次提交仍然保留。可以重试或改交老师。"
    : "AI 评估者暂时无法完成评价，本次提交仍然保留。可以重试或改交老师。";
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
