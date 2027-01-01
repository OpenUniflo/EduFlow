import {taskChoiceTitles} from "../classroom/labels";
import type {CourseAssignment} from "../types";
import {inputOperation,type OutputContract,type OutputDeclaration} from "../learningPoints/outputContract";

type Props={
  workflow:boolean;assignments:CourseAssignment[];editing:string|undefined;
  value:OutputContract;change:(next:OutputContract)=>void;
};

export function answerOutput():OutputDeclaration {
  return {id:crypto.randomUUID(),type:"text",field:"answer",name:"回答"};
}

export function OutputContractEditor({workflow,assignments,editing,value,change}:Props) {
  const taskTitles=taskChoiceTitles(assignments);
  const {outputs,references}=value;
  const empty=inputOperation(references,{});
  const sources=assignments.filter(t=>t.id!==editing).flatMap(task=>
    (task.outputContract?.outputs??[]).filter(o=>workflow || o.type==="text")
      .map(output=>({task,output,key:JSON.stringify([task.id,output.id])})));
  function replace(index:number,output:OutputDeclaration) {
    change({...value,outputs:outputs.map((o,i)=>i===index ? output : o)});
  }
  return <details className="cw-output-settings">
    <summary>本次产出与来源 · {outputs.length} 项输出 · {references.length} 项引用</summary>
    <p>无需复用的练习可以留空。保存成果由学生确认，不会自动提交。</p>
    {!!references.length && <p>学生尚无成果时可进入学习。{empty.allowed
      ? "可以跳过引用，使用自己的输入。"
      : "运行或提交前还需选择成果，对应输入为"+empty.missing.map(link=>link.input||"未指定").join("、")+"。"}本预览不读取学生的私人版本。</p>}
    {outputs.map((output,i)=><fieldset key={output.id}>
      <label>输出名称<input value={output.name} maxLength={180} onChange={e=>replace(i,{...output,name:e.target.value})}/></label>
      {workflow && <label>保留内容<select value={output.type} onChange={e=>{
        const type=e.target.value;
        const shared={id:output.id,name:output.name};
        replace(i,type==="workflow" ? {...shared,type} : {...shared,type:type==="json"?"json":"text",field:""});
      }}>
        <option value="workflow">工作流定义</option><option value="text">文本字段</option><option value="json">结构化数据字段</option>
      </select></label>}
      {workflow && output.type!=="workflow" && <label>运行输出字段<input value={output.field} onChange={e=>replace(i,{...output,field:e.target.value})}/></label>}
      <button type="button" onClick={()=>change({...value,outputs:outputs.filter(o=>o.id!==output.id)})}>移除输出</button>
    </fieldset>)}
    {(workflow || !outputs.length) && <button type="button" onClick={()=>{
      const item:OutputDeclaration=workflow ? {id:crypto.randomUUID(),type:"workflow",name:"工作流"} : answerOutput();
      change({...value,outputs:[...outputs,item]});
    }}>添加保留输出</button>}
    {references.map((link,i)=>{
      const key=JSON.stringify([link.taskId,link.outputId]);
      const current=sources.find(s=>s.key===key);
      const update=(changes:Partial<typeof link>)=>change({...value,references:references.map((item,j)=>j===i?{...link,...changes}:item)});
      return <fieldset key={i}>
        <label>来源实践及输出<select value={key} onChange={e=>{
          const selected=sources.find(s=>s.key===e.target.value);
          if(selected) update({taskId:selected.task.id,outputId:selected.output.id,alternatives:[],allowSelf:false,
            input:workflow ? selected.output.type==="workflow"?"workflow":"" : "answer"});
        }}>
          {!current && <option value={key}>请选择有效来源</option>}
          {sources.map(s=><option key={s.key} value={s.key}>{taskTitles.get(s.task.id)??s.task.title} · {s.output.name}</option>)}
        </select></label>
        {workflow && current?.output.type!=="workflow" && <label>目标输入字段<input value={link.input} onChange={e=>update({input:e.target.value})}/></label>}
        {current && <details><summary>其他可选来源 · {link.alternatives?.length??0}</summary>
          {sources.filter(s=>s.key!==key && s.output.type===current.output.type).map(s=>{
            const others=link.alternatives??[];
            const selected=others.find(o=>o.taskId===s.task.id && o.outputId===s.output.id);
            return <label key={s.key}><input type="checkbox" checked={!!selected}
              onChange={e=>update({alternatives:e.target.checked?[...others,{taskId:s.task.id,outputId:s.output.id}]:others.filter(o=>o!==selected)})}/>
              {taskTitles.get(s.task.id)??s.task.title} · {s.output.name}</label>;
          })}
        </details>}
        {current && current.output.type!=="workflow" && <label><input type="checkbox" checked={!!link.allowSelf}
          onChange={e=>update({allowSelf:e.target.checked})}/>允许学生自行提供{current.output.type==="text"?"文本":" JSON"}</label>}
        <label><input type="checkbox" checked={link.required} onChange={e=>update({required:e.target.checked})}/>必须提供此输入（任选一个来源）</label>
        <button type="button" onClick={()=>change({...value,references:references.filter((_,j)=>i!==j)})}>移除引用</button>
      </fieldset>;
    })}
    {!!sources.length && (workflow || !references.length) && <button type="button" onClick={()=>
      change({...value,references:[...references,{input:workflow?"":"answer",taskId:"",outputId:"",required:false}]})}>使用之前的产出</button>}
  </details>;
}
