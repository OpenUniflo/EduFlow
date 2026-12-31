import type {SelectedResultReceipt} from "@/shared/learning/assignmentAttempt";
import type {PracticeRun,PracticeSettings} from "../classroom/model";
import {resultOptions,resultValue,selectionKey,type FieldSelection} from "./resultContract";
import {outputText} from "../classroom/outputPresentation";
import {resultFieldLabel} from "./resultPresentation";
import {SubmittedCases} from "./SubmittedCases";

export function SelectedResults({receipt,task}:{receipt:SelectedResultReceipt;task?:Pick<PracticeSettings,"cases"|"outputSchema">}){
  const proofOnly=receipt.caseResults.every(row=>row.output===null);
  const title=proofOnly?"仅提交运行证明和版本摘要":"按案例提交的结果";
  return <section aria-label={proofOnly?"本次提交的运行证明":"本次提交的选定结果"}>
    <h3>{title}</h3>
    <p>{proofOnly?"不提交工作流定义或运行结果。":receipt.pack?"同时提交经核对的定义和固定子流程。":"仅交下列字段和来源证明，不提交工作流定义。"}运行输入、上游原件及日志均不提交。</p>
    {receipt.releaseId && <details><summary>任务发布版本</summary><p className="cw-answer-text">{receipt.releaseId}</p></details>}
    <SubmittedCases cases={task?.cases} outputSchema={task?.outputSchema} rows={receipt.caseResults} bindings={receipt.inputVersions}/>
    <details><summary>根版本 v{receipt.revision} · {receipt.referenceVersions.length} 个固定子流程 · 查看摘要</summary>
      {[receipt,...receipt.referenceVersions].map((item,i)=><p className="cw-answer-text" key={i}>
        {i?"子流程 "+i:"主流程"} · {item.workflowId} · v{item.revision} · {item.definitionHash}
        {item.dependencies.length>0 && " · 引用子流程 "+item.dependencies.map(n=>n+1).join("、")}
      </p>)}
    </details>
    {!!receipt.pack && <details><summary>查看提交的定义、脚本、提示词和固定参数</summary>
      <pre className="cw-answer-text">{JSON.stringify(receipt.pack,null,2)}</pre>
    </details>}
  </section>;
}

export function ResultChoices({task,runs,selected,change}:{
  task:PracticeSettings;runs:readonly Pick<PracticeRun,"runId"|"caseId"|"finishedAt"|"output">[];selected:FieldSelection;change(value:Set<string>):void;
}){
  const fields=task.resultFields??[];
  if(!fields.length)return null;
  const options=resultOptions(task.outputSchema);
  return <section className="cw-result-choices" aria-label="选择提交的结果字段">
    <h3>选择结果字段</h3>
    <p>同一案例使用所选运行中最近成功的一次。选交字段默认不提交。</p>
    {task.cases.map(sample=>{
      const items=fields.filter(item=>item.caseId===sample.id);
      if(!items.length)return null;
      const row=runs.filter(run=>run.caseId===sample.id).sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt))[0];
      return <fieldset key={sample.id}>
        <legend>{sample.name} · {row?"已选运行":"等待有效运行"}</legend>
        {row&&<details><summary>运行编号</summary><p className="cw-answer-text">{row.runId}</p></details>}
        {items.map(item=>{
          const key=selectionKey(item);
          const value=row && resultValue(task,item,row.output);
          const option=options.find(option=>option.field===item.field && option.type===item.type);
          const {name,unit}=option?resultFieldLabel(option):{name:item.field,unit:""};
          return <label key={key}><input type="checkbox" disabled={item.required || value===undefined}
            checked={item.required || selected.has(key)} onChange={event=>{
              const next=new Set(selected);
              if(event.target.checked)next.add(key);else next.delete(key);
              change(next);
            }}/>
            <span>{name} · {item.required?"必交":"选交"}</span>
            <strong className="cw-answer-text">{!row?"":value===undefined?"字段缺失或类型不符":outputText(value)+(unit?" "+unit:"")}</strong>
          </label>;
        })}
      </fieldset>;
    })}
  </section>;
}
