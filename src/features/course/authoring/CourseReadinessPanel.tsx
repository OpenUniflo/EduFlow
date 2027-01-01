import {completionLabel,type CompletionCriterion} from "@/shared/learning/assignmentCompletion";
import type { AssessmentWork } from "@/shared/learning/assessmentResources";
import { useEffect, useState } from "react";
import {useAuthoringAccess} from "./AuthoringAccess";
import { apiRequest } from "@/shared/api/apiClient";

type Gap={node_id:string;id:string|null;version:number|null;title:string;teaching:boolean;independent_check:boolean;work?:AssessmentWork[]};
type WorkflowDelivery={id:string;title:string;submissionMode?:"definition"|"runs"|"proofs"|"results";requirement?:string;minimumRuns:number;cases:string[]};
type Report={total:number;completionTerms?:{id:string;title:string;completionCriterion:CompletionCriterion}[];workflowDeliveries?:WorkflowDelivery[];releaseReviewed?:boolean;digest:string;gaps:Gap[];teaching?:number;independentChecks?:number;works?:number};
type Question={prompt:string;options:string[];correct:number;reason:string};
type ResourceDraft={id:string;items:Array<{id:string;title:string;lesson:string;practice:Question;check:Question|null;work:string;needsTeaching:boolean;needsCheck:boolean}>};
type Suggestion={lesson:string;assessment:string;passCondition:string};

export function CourseReadinessPanel({courseId,draft=false,privateCourse=false,onReview}:{courseId:string;draft?:boolean;privateCourse?:boolean;onReview:(digest:string)=>void}) {
  const authority=useAuthoringAccess();
  const url="/api/courses?readinessCourseId="+encodeURIComponent(courseId)+(draft ? "&draft=1" : "");
  const [report,setReport]=useState<Report>();
  const [index,setIndex]=useState(0);
  const [checks,setChecks]=useState<string[]>([]);
  const [resources,setResources]=useState<ResourceDraft>();
  const [suggestion,setSuggestion]=useState<Suggestion>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [partial,setPartial]=useState(false);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;
    setResources(undefined);setReport(undefined);setSuggestion(undefined);setPartial(false);setIndex(0);setError("");onReview("");
    void authority.run(()=>apiRequest<Report>(url)).then(value=>{
      if(!active)return;
      setReport(value);
      if((value.total || value.releaseReviewed) && !value.gaps.length)onReview(value.digest);
    }).catch(reason=>{if(active)setError(reason instanceof Error?reason.message:"读取资源失败");});
    return ()=>{active=false;};
  },[url,attempt,onReview,authority]);
  const gap=report?.gaps[index];
  async function advise() {
    if(!gap)return;
    setBusy(true);setError("");setSuggestion(undefined);
    try {setSuggestion(await authority.run(()=>apiRequest<Suggestion>(url,{method:"POST",body:JSON.stringify({node:gap.node_id,standard:gap.id})}),"write"));}
    catch(reason){setError(reason instanceof Error?reason.message:"生成建议失败，请重试。");}
    finally{setBusy(false);}
  }
  async function repair(adopt:boolean){
    if(!gap || busy)return;
    setBusy(true);setError("");
    try{
      if(adopt && resources){
        await authority.run(()=>apiRequest(url,{method:"POST",body:JSON.stringify({action:"apply-resource-draft",proposalId:resources.id,checks})}),"write");setAttempt(n=>n+1);
      } else {setChecks([]);setResources(await authority.run(()=>apiRequest<ResourceDraft>(url,{method:"POST",body:JSON.stringify({action:"draft-resources",node:gap.node_id})}),"write"));}
    }catch(reason){setError(reason instanceof Error?reason.message:"未能补充资源，请重试。");}
    finally{setBusy(false);}
  }
  return <section aria-label="个性化学习资源检查">
    <h3>个性化学习资源检查</h3>
    {report ? <p role="status">{report.total ? `已检查 ${report.total} 项，${report.gaps.length} 项待补。` : report.releaseReviewed?"已核对本次发布的学习要求。":"课程尚无可检查的目标。"}</p> : !error && <p role="status">正在核对教学活动、自测与实践…</p>}
    {!privateCourse && !!report?.completionTerms?.length && <section aria-label="实践完成条件">
      <h4>实践完成条件</h4>
      {report.completionTerms.map(task=><p key={task.id}><strong>{task.title}</strong> · {completionLabel(task.completionCriterion)}</p>)}
    </section>}
    {!privateCourse && !!report?.workflowDeliveries?.length && <section aria-label="工作流提交要求">
      <h4>工作流提交要求</h4>
      {report.workflowDeliveries.map(task=><p key={task.id}><strong>{task.title}</strong> · {task.requirement ?? (task.submissionMode==="definition"
        ? "仅交已保存的定义和固定版本子流程，无需运行，个人连接、运行输入、结果及日志不提交。"
        : <>{task.submissionMode==="proofs"?"仅交运行证明和版本摘要":task.submissionMode==="runs"?"交工作流和本机运行证明，运行结果不提交":"按原要求交工作流和运行结果"}
          {!!task.cases.length && <> · 每个案例至少一次（{task.cases.join("、")}），共至少 {Math.max(task.minimumRuns,task.cases.length)} 次</>}</>)}</p>)}
    </section>}
    {report?.teaching !== undefined && <p>有教学活动 {report.teaching} 项，支持独立自测 {report.independentChecks} 项，作品任务 {report.works} 项。</p>}
    {gap && <><label>待补项目<select value={index} disabled={busy} onChange={e=>{setResources(undefined);setIndex(Number(e.target.value));setSuggestion(undefined);}}>
      {report?.gaps.map((item,i)=><option key={JSON.stringify([item.node_id,item.id,item.version])} value={i}>{item.title}</option>)}
    </select></label>
    <p>{[!gap.id && "缺少已确认的学习标准",!gap.teaching && "缺少对应教学活动",!gap.independent_check && !gap.work?.length && (privateCourse?"缺少独立检查":"缺少独立检查或可评分作品")].filter(Boolean).join(" · ")}</p>
    <button type="button" disabled={busy} onClick={()=>void advise()}>{busy?"正在生成…":"请模型建议补充方案"}</button>
    {suggestion && <dl>{!gap.teaching && <><dt>教学活动</dt><dd>{suggestion.lesson}</dd></>}{!gap.independent_check && !gap.work?.length && <><dt>考核方式</dt><dd>{suggestion.assessment}</dd><dt>验收依据</dt><dd>{suggestion.passCondition}</dd></>}</dl>}
    {gap.id && <button type="button" disabled={busy} onClick={()=>void repair(false)}>生成此学习点的资源草稿</button>}
    {resources && <section><h4>待审核的课程资源</h4>{resources.items.map(item=><article key={item.id}><strong>{item.title}</strong>
      {item.needsTeaching && <><p>{item.lesson}</p><p>练习 · {item.practice.prompt}</p><ol>{item.practice.options.map((v,i)=><li key={v}>{v}{i===item.practice.correct?"（正确）":""}</li>)}</ol><p>{item.practice.reason}</p></>}
      {item.needsCheck && (!privateCourse && item.check ? <><p>独立检查 · {item.check.prompt}</p><ol>{item.check.options.map((v,i)=><li key={v}>{v}{i===item.check!.correct?"（正确）":""}</li>)}</ol><p>{item.check.reason}</p><label><input type="checkbox" checked={checks.includes(item.id)} onChange={e=>setChecks(e.target.checked?[...checks,item.id]:checks.filter(id=>id!==item.id))}/>此题能独立证明整项标准，采用作正式检查</label></>:
      <p>{privateCourse?"个人课程可自行练习、保存作品。独立取证请使用正式检查。":item.work||"请通过真实作品独立取证。"}</p>)}</article>)}
      <button disabled={busy} onClick={()=>setResources(undefined)}>退回资源草稿</button>
      <button disabled={busy} onClick={()=>void repair(true)}>确认采用已核对的资源</button></section>}
    <label><input type="checkbox" checked={partial} onChange={e=>{setPartial(e.target.checked);onReview(e.target.checked?report!.digest:"");}}/>我已核对缺口，仅启用已有内容</label></>}
    {error && <p role="alert">{error}</p>}
    <button type="button" disabled={busy} onClick={()=>setAttempt(n=>n+1)}>重新核对</button>
  </section>;
}
