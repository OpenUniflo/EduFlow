import {submissionSummary} from "../practice/resultPresentation";
import {useState} from "react";
import {assertSubmissionSafe} from "@/shared/learning/submissionPrivacy";
import {buildPracticeResponse} from "../practice/practiceModel";
import {projectFields,projectedDelivery,requiredCases,validResultFields,validResultSettings} from "../practice/resultContract";
import {ResultChoices} from "../practice/SelectedResults";
import type {simulateCourse} from "./courseSimulation";

import {caseSelectionComplete,minimumCaseProofs,type PracticeTask} from "./model";
import {Modal} from "./RatingStudio";

type Example={caseId:string;runId:string};
export type Scenario={
  task:PracticeTask;
  simulation:ReturnType<ReturnType<typeof simulateCourse>["eligibility"]>;
  change(status:"started"|"submitted"):void;
};

// Keep only explicit hypothetical successes. No launch, account, document,
// execution receipt, clock or file is needed to explore these conditions.
export function useSimulationWork({task,simulation,change}:Scenario){
  const [saved,save]=useState(false);
  const [examples,set]=useState<Example[]>([]);
  const [confirming,confirm]=useState(false);
  const mutable=simulation.canStart;
  const submitted=simulation.viewOnly;
  const work=!!task.workflowTemplateId || (task.guidance??task.rubric)?.source==="choose";
  const canRun=simulation.canRun && saved;
  const canPrepare=simulation.canPrepareSubmit && saved;
  const counts=task.cases.map(sample=>examples.filter(e=>e.caseId===sample.id).length);
  const recent=task.cases.flatMap(({id})=>{
    const example=examples.find(e=>e.caseId===id);
    return example?[{...example,output:null,startedAt:"",finishedAt:""}]:[];
  });
  function run(ids:string[]){
    if(!canRun)return;
    set(old=>[...ids.map((caseId,i)=>({caseId,runId:"模拟第 "+(old.length+i+1)+" 次"})).reverse(),...old]);
  }
  const setup=submitted?<p role="status">只读模拟 · {simulation.status==="submitted"?"待评价":simulation.cta}。没有正式回执。</p>:
    !work?<p role="status">缺少工作流来源，无法模拟这个版本的提交。</p>:
    <label><input type="checkbox" checked={saved} disabled={!mutable} onChange={e=>{
      const checked=e.target.checked;
      if(checked && !simulation.started)change("started");
      save(checked);set([]);confirm(false);
    }}/>假设学生已保存合规的当前作品{task.cases.length>0 && "，且模拟运行所需资源已就绪"}</label>;
  const controls=<>{setup}
    {!!task.cases.length && !submitted && <p role="status">仅演示成功次数 · 已模拟 {examples.length} 次。不会实际运行、读取个人作品或提交。</p>}
    {canPrepare && confirming && <WorkConfirmation task={task} simulation={simulation} examples={examples}
      close={()=>confirm(false)} submit={()=>{confirm(false);change("submitted")}}/>}
  </>;
  return {controls,mutable,saved,submitted,canRun,canPrepare,counts,recent,run,prepare:()=>confirm(true)};
}

function WorkConfirmation({task,simulation,examples,close,submit}:Pick<Scenario,"task"|"simulation">&{
  examples:Example[];close():void;submit():void;
}){
  const [outputs,enter]=useState<Record<string,string>>({});
  const [fields,choose]=useState(new Set<string>());
  const projected=projectedDelivery(task.submissionMode);
  const legacyPlatform=simulation.platform && !task.submissionMode;
  const requires=task.submissionMode==="runs" || projected || legacyPlatform;
  const cases=requiredCases(task);
  const candidates=new Map(examples.filter(row=>cases.some(c=>c.id===row.caseId)).map(row=>[row.runId,row]));
  const {proofs,latest}=minimumCaseProofs(candidates,task.minimumRuns);
  const missing=cases.filter(sample=>!latest.has(sample.id));
  const covered=caseSelectionComplete(task,proofs,()=>true);
  let reason="";
  if(!simulation.canSubmit)reason=simulation.reason??"请先模拟学生开始本次实践。";
  else if(requires && !cases.length)reason="未能确认本版要求的运行案例，无法模拟确认。";
  else if(requires && !covered)reason=missing.length?"以下案例还没有模拟运行："+missing.map(c=>c.name).join("、"):
    "尚未达到本版的独立运行次数要求。";
  const current=task.cases.filter(c=>task.resultFields?.some(field=>field.caseId===c.id));
  const runs=[...latest.values()].map(row=>{
    const raw=outputs[row.caseId];
    let output=null;
    if(raw?.trim()){
      try{output=JSON.parse(raw);assertSubmissionSafe(output);}
      catch{output=null;reason="请使用不含私有信息的有效示例 JSON。";}
    }
    return {...row,output,finishedAt:""};
  });
  if(!reason && projected){
    try{
      const rows=proofs.map(row=>{
        const run=runs.find(r=>r.runId===row.runId);
        return {...row,output:task.submissionMode==="results" && run?projectFields(task,row.caseId,run.output,fields):null};
      });
      if(!validResultSettings(task) || task.submissionMode==="results" && !validResultFields(task,rows))
        reason="本版结果字段或案例依据不完整，请核对。";
    }catch{reason="请按本版声明补齐必交字段，并核对示例值的类型。";}
  }
  return <Modal title="模拟确认提交" close={close} footer={<>
    <button onClick={close}>返回修改</button>
    <button disabled={!!reason} onClick={submit}>确认模拟提交</button>
  </>}>
    <p>只演示提交条件，不生成真实证明或回执。</p>
    <p>{submissionSummary(task)}</p>
    {requires && <p>指定案例已覆盖 {latest.size}/{cases.length}，本次选用 {proofs.length} 次独立模拟运行。</p>}
    {task.submissionMode==="results" && covered && <>
      {current.map(c=><label key={c.id}>{c.name} · 示例结果 JSON
        <textarea rows={2} maxLength={12000} value={outputs[c.id]??""} onChange={e=>{
          enter({...outputs,[c.id]:e.target.value});choose(new Set());
        }}/>
      </label>)}
      <ResultChoices task={task} runs={runs} selected={fields} change={choose}/>
    </>}
    {reason && <p role="status">{reason}</p>}
  </Modal>;
}

export function SimulationAnswer({simulation,change}:Pick<Scenario,"simulation"|"change">){
  const [note,edit]=useState("");
  const [link,attach]=useState("");
  const [open,show]=useState(false);
  if(simulation.viewOnly)return <p>只读模拟 · {simulation.status==="submitted"?"待评价":simulation.cta}。没有正式回执。</p>;
  if(!simulation.started)return <button disabled={!simulation.canStart} onClick={()=>change("started")}>模拟开始作答</button>;
  const response=buildPracticeResponse("unified",{note,link,attachmentIds:[],attachmentNames:[]});
  const text=response?.kind==="answer"?response.text:"";
  let reason=!simulation.canSubmit?simulation.reason??"请先选用必需的成果。":
    !text || text.length>12000?"请填写示例回答或作品链接，共限 12000 字。":
    simulation.answerInputs.some(value=>!text.includes(value))?"示例回答中缺少模拟选用的成果。":"";
  try{assertSubmissionSafe(response);}catch{reason="请移除私密内容后再试。";}
  return <><form onSubmit={event=>{event.preventDefault();show(!reason)}}>
    <h2>模拟回答</h2>
    <label>文字说明<textarea rows={5} value={note} disabled={!simulation.canStart} maxLength={12000} onChange={e=>edit(e.target.value)}/></label>
    <label>作品链接（可选）<input type="url" value={link} disabled={!simulation.canStart} onChange={e=>attach(e.target.value)}/></label>
    {!!simulation.answerInputs.length && <button type="button" onClick={()=>edit([note,...simulation.answerInputs.filter(v=>!note.includes(v))].filter(Boolean).join("\n"))}>引用选定的示例文字</button>}
    <p role="status">{reason || "仅使用示例内容，离开后不保留。"}</p>
    <button type="submit" disabled={!!reason}>模拟提交回答</button>
  </form>
    {open && !reason && <Modal title="模拟确认回答" close={()=>show(false)}
      footer={<button type="button" onClick={()=>change("submitted")}>确认模拟提交</button>}>
      <p>仅演示，不会实际提交或触发评价。</p><p>{text}</p>
    </Modal>}
  </>;
}
