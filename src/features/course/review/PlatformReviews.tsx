import {SelectedResults} from "../practice/SelectedResults";
import {SubmittedCases} from "../practice/SubmittedCases";
import {inputOrigin} from "../learningPoints/outputContract";
import {useState,useEffect,type SyntheticEvent} from "react";
import {useSearchParams} from "react-router-dom";
import {BrowserEvaluation} from "@/features/learning/BrowserEvaluation";
import {browserAI} from "@/shared/browser/release";
import {PersonalGoalReview} from "../pages/PersonalGoalReview";
import {applicationServices} from "@/app/services/applicationServices";
import type {ReviewDetail,AssignmentSubmissionDetail,AssignmentSubmissionReview} from "@/features/learning/state/ApiLearnerStateService";
import {assignmentStatusPresentation} from "@/shared/learning/assignmentPresentation";
import {FrozenRunResult} from "@/features/workflow/editor/v2/RunOutput";
import {Pill} from "@/shared/ui/Pill";
import {filterReviews} from "./reviewQueue";
import {ReviewCounts,ReviewStatus} from "./ReviewControls";
import "../pages/courseManagement.css";

type SubmissionSnapshot = NonNullable<Extract<AssignmentSubmissionDetail["response"], { kind: "workflow" }>["workflowSnapshot"]>;

function formatReviewValue(value: unknown) {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function FrozenReferenceDetails({ reference }: {
  reference: NonNullable<SubmissionSnapshot["references"]>[number];
}) {
  return <li>
    <details>
      <summary>{reference.name} · 版本 {reference.revision} · 环境 {reference.environmentRef}</summary>
      <p>工作流 {reference.workflowId} · 定义哈希 {reference.definitionHash}</p>
      <pre>{formatReviewValue(reference.definition)}</pre>
    </details>
  </li>;
}

function ReviewSubmissionDetails({ submission, load, accountId, version }: {
  version?:NonNullable<AssignmentSubmissionReview["versions"]>[number];
  accountId: string;
  submission: AssignmentSubmissionReview;
  load(attemptId: string): Promise<ReviewDetail>;
}) {
  const [result, setDetail] = useState<ReviewDetail | null>(null);
  const detail=result && "response" in result ? result : undefined;
  const attemptId=version?.attemptId??submission.attemptId;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const queuedSnapshot = !version && submission.response?.kind === "workflow" ? submission.response.workflowSnapshot : undefined;
  const lazySnapshot = Boolean(version || submission.attemptId && (queuedSnapshot || submission.hasInputs || submission.response?.attachmentSourceIds?.length));
  const snapshot: SubmissionSnapshot | undefined = (detail?.response.kind === "workflow" ? detail.response.workflowSnapshot : undefined) ?? queuedSnapshot;
  const response = detail?.response ?? (version ? undefined : submission.response);

  async function loadDetail() {
    if (!attemptId || loading) return;
    setLoading(true);
    setError("");
    try {
      setDetail(await load(attemptId));
    } catch (loadError) {
      console.error("Assignment frozen submission lookup failed", loadError);
      setError("冻结提交读取失败，请重试。");
    } finally {
      setLoading(false);
    }
  }

  function handleToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.open) { setDetail(null); return; }
    if (!lazySnapshot || loading || error) return;
    void loadDetail();
  }

  if(result && "withdrawnAt" in result)return <p>第 {version?.attemptNumber??submission.attemptNumber} 次提交已于 {new Date(result.withdrawnAt).toLocaleString()} 撤回。</p>;
  if (!submission.response && !version) return null;
  return <details onToggle={handleToggle}>
    <summary>{version ? "历史提交 · 第 "+version.attemptNumber+" 次 · "+new Date(version.submittedAt).toLocaleString() : queuedSnapshot?.delivery==="proofs" ? "查看本机运行证明与版本摘要" : queuedSnapshot?.delivery==="results" ? "查看选定结果与版本摘要" : queuedSnapshot?.delivery==="definition" ? "查看冻结工作流定义" : queuedSnapshot ? "查看冻结版本与完整输出" : "查看本次提交"}</summary>
    {version && detail && <>
      <p>{detail.readOnlyReason} {detail.assignmentTitle} · {detail.courseRevision}</p>
      <p>{detail.brief?.description}</p>
      {detail.brief?.requirements?.map((text,i)=><p key={i}>{text}</p>)}
      <p>{detail.brief?.expectedOutput}</p>
      {detail.criteria?.map((item,i)=><p key={i}>{item.rubric}</p>)}
      {detail.feedback?.criterionReview?.map((item,i)=><p key={i}>{item.rubric} · {item.passed?"达到":"需修改"} · {item.evidence}</p>)}
    </>}
    {snapshot ? <p><strong>{snapshot.name ?? "工作流"}</strong> · 冻结版本 v{snapshot.revision ?? "?"}{snapshot.delivery==="proofs" ? " · 学生提供的本机运行证明" : snapshot.delivery==="results" ? " · 学生提供的选定结果" : snapshot.delivery==="definition" ? " · 学生提供的工作流定义，无需运行" : snapshot.origin === "browser" ? " · 学生提供的本机运行快照" : ""}</p> : null}
    {lazySnapshot && loading ? <p role="status">正在读取冻结提交…</p> : null}
    {lazySnapshot && error ? <div className="ef-teach-alert" role="alert">
      {error}
      <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => void loadDetail()}>重试</button>
    </div> : null}
    {detail?.inputs?.map(item=><details key={item.input} className="ef-teach-attachment">
      <summary>提交时引用 · {item.input} · {inputOrigin(item)} · v{item.version}</summary>
      <pre>{formatReviewValue(item.body.value)}</pre>
    </details>)}
    {detail?.attachments?.map(file => <details key={file.id} className="ef-teach-attachment">
      <summary>阅读提交附件 · {file.title}</summary>
      <details className="ef-teach-checksum"><summary>文件校验值</summary><code>{file.sha256}</code></details>
      <pre>{file.lines.map(line => line.text).join("\n")}</pre>
    </details>)}
    {snapshot?.selectedResults ? <SelectedResults receipt={snapshot.selectedResults}/> : snapshot ? <>
      <p>工作流 {snapshot.workflowId ?? "未知工作流"} · 定义哈希 {snapshot.definitionHash ?? "未记录"}</p>
      {!lazySnapshot || detail ? <>
        {snapshot.delivery!=="definition" && <>
        <strong>运行输出</strong>
        <SubmittedCases rows={snapshot?.caseResults} format={formatReviewValue}/>
        {snapshot.resultPresentation ? <FrozenRunResult snapshot={snapshot}/> : null}
        {snapshot.output == null ? <p>本次提交没有保存运行输出。</p> : snapshot.resultPresentation
          ? <details><summary>原始输出 JSON</summary><pre>{formatReviewValue(snapshot.output)}</pre></details>
          : <pre>{formatReviewValue(snapshot.output)}</pre>}
        </>}
        <strong>冻结定义</strong>
        {snapshot.definition === undefined ? <p>本次提交没有保存冻结定义。</p> : <pre>{formatReviewValue(snapshot.definition)}</pre>}
        {snapshot.references?.length ? <>
          <strong>固定版本子流程（{snapshot.references.length}）</strong>
          <ul className="ef-teach-frozen-references">{snapshot.references.map((reference) => <FrozenReferenceDetails
            key={`${reference.workflowId}:${reference.revision}:${reference.environmentRef}`}
            reference={reference}
          />)}</ul>
        </> : null}
      </> : null}
    </> : response?.kind === "answer" ? <p className="ef-teach-answer">{response.text}</p> : response ? <pre>{JSON.stringify(response, null, 2)}</pre> : null}
    {!version && browserAI && response ? <BrowserEvaluation accountId={accountId} contextId={`review:${submission.attemptId}`}
      title="提交内容反馈" criteria={submission.criteria?.map(item => item.rubric)}
      submission={JSON.stringify({ response, attachments: detail?.attachments?.map(file => file.lines.map(line => line.text).join("\n")) })} /> : null}
  </details>;
}

export function PlatformReviews({owner}:{owner:string}) {
  const [query,setQuery]=useSearchParams();
  const [items,setItems]=useState<AssignmentSubmissionReview[]>();
  const [error,setError]=useState("");
  const course=query.get("course");
  const task=query.get("task");
  const service=applicationServices.learnerStateService;
  async function reload(){
    setError("");
    try{
      const result=await service.listAssignmentSubmissions();
      setItems(result.submissions);
    }catch{
      setItems(undefined);
      setError("无法读取批阅队列，请重试。");
    }
  }
  useEffect(()=>{void reload();},[owner]);
  if(error)return <section role="alert">{error}<button onClick={()=>void reload()}>重试</button></section>;
  if(!items)return <p role="status">正在读取批阅队列…</p>;
  function label(row:AssignmentSubmissionReview){
    return row.courseTitle??applicationServices.courseRepository.getCourse(row.courseId)?.course.title??"课程";
  }
  const courses=new Map(items.map(row=>[row.courseId,label(row)]));
  const selected=items.filter(row=>!course||row.courseId===course);
  const tasks=new Map(selected.map(row=>[row.assignmentId,row.assignmentTitle??"原任务"]));
  const rows=selected.filter(row=>!task||row.assignmentId===task).map(row=>({
    row,id:row.attemptId??"",status:row.status,revision:row.courseRevision,
  }));
  const versions=new Map(rows.flatMap(r=>r.revision?[[r.revision,r.revision] as const]:[]));
  const queue=filterReviews(rows,query);
  function filter(name:string,title:string,choices:Map<string,string>,clear:string[]){
    return <label>{title}<select value={query.get(name)??""} onChange={e=>{
      const next=new URLSearchParams(query);
      for(const field of [...clear,"receipt"])next.delete(field);
      if(e.target.value)next.set(name,e.target.value);else next.delete(name);
      setQuery(next,{replace:true});
    }}><option value="">全部</option>{[...choices].map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>;
  }
  return <section className="ef-teach-review ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24">
    <header><h1>平台课程与评审邀请</h1><button onClick={()=>void reload()}>刷新</button></header>
    <div className="cw-roster-filters">
      {filter("course","课程",courses,["task","version"])}
      {course&&filter("task","任务",tasks,["version"])}
      {versions.size>0&&filter("version","题面版本",versions,[])}
      <ReviewStatus value={queue.status}/>
    </div>
    <ReviewCounts queue={queue}/>
    {!queue.total&&<p role="status">当前筛选下没有提交。</p>}
    <div className="ef-teach-review-list">
      {queue.visible.map(({row:submission,id})=>{
        const status=assignmentStatusPresentation(submission.status);
        const brief=submission.brief;
        return <article key={id||JSON.stringify([submission.courseId,submission.assignmentId,submission.learnerUserId])}>
          <div className="ef-teach-review-copy">
            <strong>{submission.assignmentTitle??"原任务"}</strong>
            <span>{label(submission)} · {submission.learnerName} · 第 {submission.attemptNumber??"?"} 次提交</span>
            {submission.submittedAt&&<time dateTime={submission.submittedAt}>{new Date(submission.submittedAt).toLocaleString()}</time>}
            {brief&&<details><summary>原题面 {submission.courseRevision}</summary>
              <p>{brief.description}</p>{brief.requirements?.map((r,i)=><p key={i}>{r}</p>)}<p>{brief.expectedOutput}</p>
            </details>}
            <ReviewSubmissionDetails accountId={owner} submission={submission}
              load={async attemptId=>(await service.getAssignmentSubmissionReview(attemptId)).submission}/>
            {submission.versions?.map(version=><ReviewSubmissionDetails key={owner+version.attemptId}
              accountId={owner} submission={submission} version={version}
              load={async id=>(await service.getAssignmentSubmissionReview(id)).submission}/>)}
            {submission.termsChanged&&<p>任务已更新。本次批阅沿用提交时的要求。</p>}
            {submission.feedback?.criterionReview?.map((item,index)=>
              <p key={index}>{item.rubric} · {item.passed?"达到":"需修改"} · {item.evidence}</p>)}
          </div>
          <Pill tone={status.tone}>{status.label}</Pill>
          {submission.readOnlyReason||!id||!submission.criteria?.length
            ?<p>{submission.readOnlyReason??"缺少原提交或标准，暂时只能查看。"}</p>
            :submission.status==="submitted"||submission.standards?.length
              ? <PersonalGoalReview key={owner+id} actor={owner} submission={submission} onSaved={reload}/>
              :null}
        </article>;
      })}
    </div>
  </section>;
}
