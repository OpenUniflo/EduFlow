import { LinkedWorkDetails } from "../practice/LinkedWorkDetails";
import {SelectedResults} from "../practice/SelectedResults";
import {SubmittedCases} from "../practice/SubmittedCases";
import {outputName} from "../classroom/outputPresentation";
import {useState,useEffect} from "react";
import {Button} from "@/shared/ui/Button";
import {observeClasswork} from "../classroom/client";
import {applicationServices} from "@/app/services/applicationServices";
import type {ReviewDetail,AssignmentSubmissionDetail} from "@/features/learning/state/ApiLearnerStateService";
import {FrozenRunResult} from "@/features/workflow/editor/v2/RunOutput";
import {ReviewRecord,ReviewFeedback} from "./ReviewControls";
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

/** A bookmarked, server-authorized snapshot. Do not load a list or offer
 * writes even if an older service still reports grading permissions. */
export function HistoricalReview({attemptId}:{attemptId:string}){
  const [generation,retry]=useState(0);
  const [result,setDetail]=useState<ReviewDetail | null>();
  useEffect(()=>observeClasswork(()=>retry(n=>n+1)),[]);
  useEffect(()=>{
    let active=true;
    setDetail(undefined);
    if(attemptId)void applicationServices.learnerStateService.getAssignmentSubmissionReview(attemptId)
      .then(({submission})=>{
        if(active)setDetail(submission?.attemptId===attemptId?submission:null);
      }).catch(()=>{if(active)setDetail(null);});
    return ()=>{active=false;};
  },[attemptId,generation]);
  const detail=result && "response" in result?result:undefined;
  const response=detail?.response;
  const snapshot=response?.kind==="workflow"?response.workflowSnapshot:undefined;
  return <section className="cw-card">
    <h1>历史回执 · 只读</h1>
    {!attemptId ? <p role="alert">无法确认这份历史回执。</p> :
      result===undefined ? <p role="status">正在核对回执权限…</p> :
      !result ? <div role="alert">回执不可用或已无查看权限。 <Button variant="secondary" size="32" onClick={()=>retry(n=>n+1)}>重试</Button></div> :
      "withdrawnAt" in result && <p>已于 {new Date(result.withdrawnAt).toLocaleString()} 撤回。</p>}
    {detail && <>
      <ReviewRecord historical title={detail.assignmentTitle} version={detail.courseRevision}
        submittedAt={detail.submittedAt} criteria={detail.criteria?.map(c=>c.rubric)}>
        <p>{detail.brief?.description}</p>
        {detail.brief?.requirements?.map((text,i)=><p key={i}>{text}</p>)}
        <p>{detail.brief?.expectedOutput}</p>
        {detail.termsChanged&&<p>任务已更新。这里显示提交时的要求。</p>}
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
    </>}
  </section>;
}
