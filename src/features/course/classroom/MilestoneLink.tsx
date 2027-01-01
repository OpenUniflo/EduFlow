import {useState} from "react";
import {ArrowDown} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {validateDependencyAddition} from "../authoring/courseAuthoringDraft";
import {answerOutput} from "../authoring/OutputContractEditor";
import {candidates,fieldKind,fieldSchema,matchingFieldSchema,outputContractSchema,type OutputDeclaration} from "../learningPoints/outputContract";
import type {CourseAssignment} from "../types";
import {Modal} from "./RatingStudio";
import {taskChoiceTitles} from "./labels";

type Props={
  assignments:CourseAssignment[];
  from:string[];
  to:string[];
  busy:boolean;
  error:string;
  save:(next:CourseAssignment[])=>void;
  close:()=>void;
};

function compatibleInputs(source:CourseAssignment, port:OutputDeclaration|undefined, target:CourseAssignment){
  if(!port)return [];
  if(port.type==="workflow")return target.mode==="workflow"?["workflow"]:[];
  const spec=fieldSchema({...source,...source.classPractice},"output",port.field);
  if(fieldKind(spec)!==port.type)return [];
  const fields=target.mode==="instruction"?["answer"]:Object.keys(target.classPractice?.inputSchema?.properties??{});
  return fields.filter(name=>matchingFieldSchema(fieldSchema({...target,...target.classPractice},"input",name),spec));
}

export function MilestoneLink({assignments,from,to,busy,error,close,save}:Props){
  const titles=taskChoiceTitles(assignments);
  const title=(id:string)=>titles.get(id)??assignments.find(task=>task.id===id)?.title;
  const [origin,chooseOrigin]=useState(from.length===1?from[0]:"");
  const [destination,chooseDestination]=useState(to.length===1?to[0]:"");
  const [port,choosePort]=useState("");
  const [field,chooseField]=useState("");
  const [must,requireInput]=useState<boolean>();
  const [generated]=useState(answerOutput);
  const source=assignments.find(t=>t.id===origin),target=assignments.find(t=>t.id===destination);
  const declared=source?.outputContract?.outputs??[];
  const create=source?.mode==="instruction" && !declared.length;
  const ports=create?[{...generated,name:source.title.slice(0,180)}]:declared;
  const output=ports.length===1?ports[0]:ports.find(item=>item.id===port);
  const fields=source && target?compatibleInputs(source,output,target):[];
  const input=fields.length===1?fields[0]:fields.includes(field)?field:"";
  const contract=target?.outputContract??{outputs:[],references:[]};
  const existing=contract.references.find(link=>link.input===input);
  const same=existing && existing.taskId===origin && existing.outputId===output?.id;
  const required=must??existing?.required??true;
  const validation=validateDependencyAddition(assignments.map(t=>t.id),assignments.flatMap(t=>
    t.outputContract?.references.flatMap(link=>candidates(link).map(item=>({source:item.taskId,target:t.id})))??[]),origin,destination);
  const issue=!existing && contract.references.length>=32?"输入数量已达上限，请先在任务设置中调整。":
    source && !ports.length?"请先在来源任务中设置本次产出。":
    source && target && output && !fields.length?"没有匹配的输入字段，请在任务设置中核对产出类型。":
    existing?.alternatives?.length?"此输入有多个可选来源，请在任务设置中调整。":
    source && target && !validation.valid && validation.reason==="cycle"?"这条连线会形成循环，请选择其他里程碑。":"";
  const blocked=busy || !!issue || !source || !target || !output || !input;
  function apply(remove=false){
    if(blocked || !target || !source || !output)return;
    const references=contract.references.filter(link=>link!==existing);
    if(!remove)references.push(same ? {...existing,required} : {taskId:source.id,outputId:output.id,input,required});
    const updated=outputContractSchema.parse({...contract,references});
    save(assignments.map(task=>{
      if(task===target)return {...task,outputContract:updated};
      if(task===source && create && !remove)return {...task,outputContract:{outputs:ports,references:task.outputContract?.references??[]}};
      return task;
    }));
  }
  function pick(ids:string[],value:string,choose:(id:string)=>void,label:string){
    return <label>{label}
      {ids.length===1?<strong>{title(value)}</strong>:<select name={label} value={value} onChange={e=>{
        choose(e.target.value);choosePort("");chooseField("");requireInput(undefined);
      }}>
        <option value="">选择任务</option>
        {ids.map(id=><option key={id} value={id}>{title(id)}</option>)}
      </select>}
    </label>;
  }
  return <Modal title={same?"调整里程碑连线":"连接里程碑"} close={()=>{if(!busy)close();}}
    footer={<>
      {same && <Button variant="ghost" className="rf-link" disabled={blocked} onClick={()=>apply(true)}>移除连线</Button>}
      <Button variant="secondary" disabled={busy} onClick={close}>取消</Button>
      <Button variant="primary" className="rf-primary" loading={busy} disabled={blocked || same && required===existing.required}
        onClick={()=>apply()}>{same?"保存修改":existing?"替换来源":"确认连接"}</Button>
    </>}>
    <fieldset className="cw-link-choice" disabled={busy}>
      {pick(from,origin,chooseOrigin,"来源任务")}
      {ports.length===1?<p>{create?"将新增产出":"使用产出"} · {output?.name}</p>:!!ports.length &&
        <label>使用产出<select name="output" value={port} onChange={e=>{choosePort(e.target.value);chooseField("");requireInput(undefined);}}>
          <option value="">选择产出</option>
          {ports.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
        </select></label>}
      <ArrowDown size={18} aria-hidden/>
      {pick(to,destination,chooseDestination,"用于任务")}
      {target && !!contract.outputs.length && <p>本次产出 · {contract.outputs.map(o=>o.name).join("、")}</p>}
      {fields.length>1?<label>输入字段<select name="input" value={input} onChange={e=>{chooseField(e.target.value);requireInput(undefined);}}>
        <option value="">选择字段</option>
        {fields.map(name=><option key={name}>{name}</option>)}
      </select></label>:target?.mode==="workflow" && input && <p>输入字段 · {input}</p>}
      {existing && !same && <p role="status">当前来源「{title(existing.taskId)??"其他任务"}」将被替换。</p>}
      {input && !issue && <label><input type="checkbox" name="required" checked={required} onChange={e=>requireInput(e.target.checked)}/>{existing?.allowSelf && same?"必须提供此输入（可自行填写）":"要求学生使用这份产出"}</label>}
      <small>仅更新课程草稿，已发布的任务和学生记录保持不变。</small>
      {(issue || error) && <p role="alert">{issue || error}</p>}
    </fieldset>
  </Modal>;
}
