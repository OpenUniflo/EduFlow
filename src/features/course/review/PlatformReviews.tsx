import { LinkedWorkDetails } from "../practice/LinkedWorkDetails";
import {SelectedResults} from "../practice/SelectedResults";
import {SubmittedCases} from "../practice/SubmittedCases";
import {outputName} from "../classroom/outputPresentation";
import {useState,useEffect,useCallback} from "react";
import {observeClasswork} from "../classroom/client";
import {useSearchParams} from "react-router-dom";
import {BrowserEvaluation} from "@/features/learning/BrowserEvaluation";
import {browserAI} from "@/shared/browser/release";
import {PersonalGoalReview} from "../pages/PersonalGoalReview";
import {applicationServices} from "@/app/services/applicationServices";
import type {ReviewDetail,AssignmentSubmissionDetail,AssignmentSubmissionReview} from "@/features/learning/state/ApiLearnerStateService";
import {assignmentStatusPresentation} from "@/shared/learning/assignmentPresentation";
import {FrozenRunResult} from "@/features/workflow/editor/v2/RunOutput";
import {Pill} from "@/shared/ui/Pill";
import {filterReviews,reviewStatusLabel} from "./reviewQueue";
import {ReviewQueueControls,ReviewRecord,ReviewFeedback} from "./ReviewControls";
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

type Version=NonNullable<AssignmentSubmissionReview["versions"]>[number];
function ReviewSubmissionDetails({submission,accountId,version,selected,reload}:{
  version?:Version;selected?:boolean;accountId:string;submission:AssignmentSubmissionReview;reload():Promise<void>;
}){
  const attemptId=version?.attemptId??submission.attemptId;
  const [open,show]=useState(!!selected);
  const [generation,retry]=useState(0);
  const [result,setDetail]=useState<ReviewDetail>();
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    setDetail(undefined);setError("");
    if(open && attemptId)void applicationServices.learnerStateService.getAssignmentSubmissionReview(attemptId)
      .then(({submission:detail})=>{
        if(detail.attemptId!==attemptId)throw Error();
        if(active)setDetail(detail);
      }).catch(()=>{if(active)setError("指定回执已不可用或读取失败，请重新核对权限。");});
    return ()=>{active=false;};
  },[open,attemptId,generation,accountId]);
  const detail=result && "response" in result?result:undefined;
  const response=detail?.response;
  const snapshot=response?.kind==="workflow"?response.workflowSnapshot:undefined;
  const queuedSnapshot=!version && submission.response?.kind==="workflow"?submission.response.workflowSnapshot:undefined;
  if(!attemptId)return null;
  return <details open={open} onToggle={event=>show(event.currentTarget.open)}>
    <summary>{version?"历史提交 · 第 "+version.attemptNumber+" 次 · "+new Date(version.submittedAt).toLocaleString()
      :queuedSnapshot?.delivery==="proofs"?"查看本机运行证明与版本摘要":queuedSnapshot?.delivery==="results"?"查看选定结果与版本摘要"
      :queuedSnapshot?.delivery==="definition"?"查看冻结工作流定义":queuedSnapshot?"查看冻结版本与完整输出":"查看本次提交"}</summary>
    {open && !result && !error && <p role="status">正在核对提交和评阅范围…</p>}
    {open && error && <div role="alert">{error}<button type="button" onClick={()=>retry(n=>n+1)}>重试</button></div>}
    {open && result && "withdrawnAt" in result && <p>已于 {new Date(result.withdrawnAt).toLocaleString()} 撤回。</p>}
    {open && detail && <>
      <ReviewRecord review={detail.review} title={detail.assignmentTitle} version={detail.courseRevision}
        submittedAt={detail.submittedAt} criteria={detail.criteria?.map(c=>c.rubric)}>
        <p>{detail.brief?.description}</p>
        {detail.brief?.requirements?.map((text,i)=><p key={i}>{text}</p>)}
        <p>{detail.brief?.expectedOutput}</p>
        {detail.termsChanged&&<p>任务已更新。本次批阅沿用提交时的要求。</p>}
      </ReviewRecord>
      <ReviewFeedback feedback={detail.feedback}/>
      {!!detail.recordedProofs?.length && <section aria-label="已记录的独立证明">
        <h3>已记录的独立证明</h3><ol>{detail.recordedProofs.map(item=>
          <li key={item.id}><strong>{item.title} · v{item.version}</strong><p>{item.location}</p></li>
        )}</ol>
      </section>}
    {snapshot ? <p><strong>{snapshot.name ?? "工作流"}</strong> · 冻结版本 v{snapshot.revision ?? "?"}{snapshot.delivery==="proofs" ? " · 学生提供的本机运行证明" : snapshot.delivery==="results" ? " · 学生提供的选定结果" : snapshot.delivery==="definition" ? " · 学生提供的工作流定义，无需运行" : snapshot.origin === "browser" ? " · 学生提供的本机运行快照" : ""}</p> : null}
    {detail.inputsUnavailableReason && <p>{detail.inputsUnavailableReason}</p>}
    {detail?.inputs?.map(item=><details key={item.input} className="ef-teach-attachment">
      <summary>提交时引用 · {outputName(item)} · v{item.version}</summary>
      <pre>{formatReviewValue(item.body.value)}</pre>
    </details>)}
    {detail?.attachments?.map(file => <details key={file.id} className="ef-teach-attachment">
      <summary>阅读提交附件 · {file.title}</summary>
      <details className="ef-teach-checksum"><summary>文件校验值</summary><code>{file.sha256}</code></details>
      <pre>{file.lines.map(line => line.text).join("\n")}</pre>
    </details>)}
    {snapshot?.selectedResults ? <SelectedResults receipt={snapshot.selectedResults}/> : snapshot ? <>
      <p>工作流 {snapshot.workflowId ?? "未知工作流"} · 定义哈希 {snapshot.definitionHash ?? "未记录"}</p>
      <>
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
      </>
    </> : response?.kind === "answer" ? <><p className="ef-teach-answer">{response.text}</p><LinkedWorkDetails work={response.linkedWork}/></> : response ? <pre>{JSON.stringify(response, null, 2)}</pre> : null}
    {detail.review?.canGrade && browserAI && response && !(response.kind==="answer" && response.linkedWork) ? <BrowserEvaluation accountId={accountId} contextId={`review:${attemptId}`}
      title="提交内容反馈" criteria={detail.criteria?.map(item => item.rubric)}
      submission={JSON.stringify({ response, attachments: detail?.attachments?.map(file => file.lines.map(line => line.text).join("\n")) })} /> : null}
      {(detail.review?.canGrade || detail.review?.canSupplement) &&
        <PersonalGoalReview key={accountId+attemptId} actor={accountId} submission={{...submission,...detail}} onSaved={reload}/>}
    </>}
  </details>;
}

export function PlatformReviews({owner}:{owner:string}) {
  const [query,setQuery]=useSearchParams();
  const [generation,refresh]=useState(0);
  const [loaded,store]=useState<{key:string;items?:AssignmentSubmissionReview[];error?:string}>();
  const course=query.get("course");
  const task=query.get("task");
  const invited=query.get("source")==="invited";
  const key=JSON.stringify([owner,generation,invited]);
  const reload=useCallback(async()=>{refresh(n=>n+1);},[]);
  useEffect(()=>observeClasswork(reload),[reload]);
  useEffect(()=>{
    let active=true;
    void applicationServices.learnerStateService.listAssignmentSubmissions(invited?"invited":"platform").then(result=>{
      if(active)store({key,items:result.submissions});
    }).catch(()=>{if(active)store({key,error:"无法读取批阅队列，请重试。"});});
    return ()=>{active=false;};
  },[key,invited]);
  if(loaded?.key===key && loaded.error)return <section role="alert">{loaded.error}<button onClick={()=>void reload()}>重试</button></section>;
  if(loaded?.key!==key || !loaded.items)return <p role="status">正在读取批阅队列…</p>;
  const items=loaded.items;
  function label(row:AssignmentSubmissionReview){
    return row.courseTitle??applicationServices.courseRepository.getCourse(row.courseId)?.course.title??"课程";
  }
  const courses=new Map(items.map(row=>[row.courseId,label(row)]));
  const selected=items.filter(row=>course===null||row.courseId===course);
  const tasks=new Map(selected.map(row=>[row.assignmentId,row.assignmentTitle??"原任务"]));
  const rows=selected.filter(row=>task===null||row.assignmentId===task).flatMap(row=>{
    const item=(version?:Version)=>({row,version,id:version?.attemptId??row.attemptId??"",
      status:version?.status??row.status,revision:version?version.courseRevision:row.courseRevision,
      review:version?.review??row.review});
    return [item(),...(row.versions??[]).map(item)];
  });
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
    <header><h1>{invited?"受邀评审":"平台作业"}</h1><button onClick={()=>void reload()}>刷新</button></header>
    <p>{invited?"只列出授权给你的评审和历史提交。":"只列出你有权批阅或回看的平台交件。保存的个人成果不进入待批阅队列。"}</p>
    <ReviewQueueControls queue={queue}>
      {filter("course","课程",courses,["task","version"])}
      {course&&filter("task","任务",tasks,["version"])}
      {versions.size>0&&filter("version","题面版本",versions,[])}
    </ReviewQueueControls>
    <div className="ef-teach-review-list">
      {!queue.visible.length && <p role="status">{invited?"当前没有匹配的评审邀请。":"当前没有匹配的作业。"}</p>}
      {queue.visible.map(({row,id,version,status,review})=>{
        const presentation=assignmentStatusPresentation(status);
        const identity=version??row;
        return <article key={JSON.stringify([owner,id,queue.receipt])}>
          <div className="ef-teach-review-copy">
            <strong>{identity.assignmentTitle??"未记录原题面"}</strong>
            <span>{label(row)} · {row.learnerName} · 第 {identity.attemptNumber??"?"} 次提交</span>
            {identity.submittedAt && <time dateTime={identity.submittedAt}>{new Date(identity.submittedAt).toLocaleString()}</time>}
            {review?.readOnlyReason && <p>{review.readOnlyReason}</p>}
            <ReviewSubmissionDetails accountId={owner} submission={row} version={version} selected={queue.receipt===id} reload={reload}/>
            {!version && !queue.version && queue.receipt===null && row.versions?.map(old=>
              <ReviewSubmissionDetails key={old.attemptId} accountId={owner} submission={row} version={old} reload={reload}/>)}
          </div>
          <Pill tone={presentation.tone}>{reviewStatusLabel(status,review,presentation.label)}</Pill>
        </article>;
      })}
    </div>
  </section>;
}
