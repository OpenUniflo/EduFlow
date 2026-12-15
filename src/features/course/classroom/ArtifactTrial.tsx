import {useCallback, useState} from "react";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import { WorkflowTransfer } from "@/features/workflow/editor/v2/WorkflowTransfer";
import { packageNeeds, packageVariables, type WorkflowPackage } from "@/features/workflow/domain/v2/workflowPackage";
import { fileLimit, obj, uploadKeys } from "@/features/workflow/domain/v2/files";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import type { JsonValue } from "@/features/workflow/domain/v2/types";
import { ruleMarks } from "./assessment";
import { browserApi } from "./taskReview";
import { Trial } from "./SubmissionTrial";
import type { PracticeCase, PracticeRun, PracticeTask } from "./model";

function example(c: PracticeCase) {
  const keys = uploadKeys(c.input);
  if (!keys.length) return structuredClone(c.input);
  const input = {...obj(c.input)};
  for (const key of keys) delete input[key];
  return input;
}

export function ArtifactTrial({task,pack,onTrace}:{
  task:PracticeTask; pack:WorkflowPackage; onTrace:(trace?:PracticeRun)=>void;
}) {
  const [index, select] = useState(0);
  const [configure, show] = useState(false);
  const [bound, bind] = useState<WorkflowPackage>();
  const [input, change] = useState<JsonValue>(()=>example(task.cases[0]));
  const [error, fail] = useState("");
  const [source, start] = useState<PracticeRun>();
  const [results, record] = useState<Record<string, PracticeRun>>({});
  const sample = task.cases[index];
  const schema = pack.root.definition.inputSchema;
  const resources = packageNeeds(pack).length + packageVariables(pack).length;
  const ready = bound ?? (!resources ? pack : undefined);
  const capture = useCallback((run:PracticeRun)=>{
    onTrace(run);
    if (run.finishedAt) record(old=>({...old,[run.caseId]:run}));
    else if (run.runId === "trial-pending") record(old=>{
      const next={...old};
      delete next[run.caseId];
      return next;
    });
  },[onTrace]);
  function reset(){
    start(undefined);
    onTrace(undefined);
    fail("");
  }
  function run(){
    if(!ready || error)return;
    if(fileLimit(input) || !validateSchemaValue(schema,input).valid){
      fail(fileLimit(input) || "请检查测试输入并补齐必填字段。");return;
    }
    start({caseId:sample.id, document:ready.root, references:ready.children.map(c=>c.definition),
      input:structuredClone(input),steps:[],output:null,startedAt:"",finishedAt:"",runId:""});
  }
  const result=results[sample.id];
  return <section className="cw-grade-form">
    <p>使用自己的连接和文件。运行结果只保留在当前浏览器，不会写入学生作品。</p>
    <label>测试案例<select aria-label="测试案例" value={index} onChange={e=>{
      const i=Number(e.target.value);
      reset(); select(i); change(example(task.cases[i]));
    }}>{task.cases.map((c,i)=><option key={c.id} value={i}>{results[c.id]?"已试跑 · ":""}{c.name}</option>)}</select></label>
    {!source ? <>
      {!!resources && <button type="button" onClick={()=>show(true)}>{bound?"重新选择试运行资源":"配置试运行资源"}</button>}
      {configure&&<WorkflowTransfer api={browserApi()} close={()=>show(false)}
        request={{mode:"configure",complete:true,pack,save:()=>{},trial:bind}}/>}
      <SchemaForm key={sample.id} schema={schema} value={input} label="教师测试输入"
        onChange={v=>{change(v);fail("")}} onInvalid={fail}/>
      {error&&<p role="alert">{error}</p>}
      <button type="button" className="primary" disabled={!ready||!!error} onClick={run}>开始试运行</button>
    </> : <>
      <button type="button" onClick={reset}>返回测试设置</button>
      <Trial source={source} onTrace={capture}/>
      {result && task.rubric && ruleMarks(task.rubric,sample,result.output).map(m=>
        <p key={m.id}>{task.rubric?.criteria.find(c=>c.id===m.id)?.name} · {m.reason}</p>)}
    </>}
  </section>;
}
