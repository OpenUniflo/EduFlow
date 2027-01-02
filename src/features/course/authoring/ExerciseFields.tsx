import {GuidedRow,useGuidance} from "./ScoringEditor";
import { type ReactNode } from "react";
import { ArrowDown,ArrowUp,ArrowRight,GripVertical,Plus,X } from "lucide-react";
import { arrayMove,SortableContext,useSortable,verticalListSortingStrategy,sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { DndContext,PointerSensor,KeyboardSensor,useSensor,useSensors,closestCenter } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@/shared/ui/Button";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { RichTextContent } from "@/shared/content/RichTextContent";
import type { MicroInteraction, MicroStep } from "@/features/learning/micro/microLearning";
import { choice,newId,rubric,type Exercise } from "./exerciseDraft";

function Row({index,ruleIndex,id,children,move,count,remove}:{ruleIndex:number;id:string;index:number;children:ReactNode;move:(to:number)=>void;count:number;remove?:()=>void}){
  const {attributes,listeners,setNodeRef,transform,isDragging}=useSortable({id});
  const tools=<div className="me-tools">
      <button type="button" disabled={!index} aria-label="向上移" onClick={()=>move(index-1)}><ArrowUp size={15}/></button>
      <button type="button" disabled={index===count-1} aria-label="向下移" onClick={()=>move(index+1)}><ArrowDown size={15}/></button>
      <button type="button" disabled={!remove} aria-label={"移除第 "+(index+1)+" 项"} onClick={remove}><X size={16}/></button>
    </div>;
  return <div ref={setNodeRef} className="me-option" data-lift={isDragging} style={{transform:CSS.Translate.toString(transform)}}>
    <GuidedRow index={ruleIndex} tools={tools}>
    <button type="button" className="me-grip" {...attributes} {...listeners} aria-label={"拖动第 "+(index+1)+" 项"}><GripVertical size={16}/></button>
    {children}
    </GuidedRow>
  </div>;
}
function Rows({values,add,min=2,render,apply}:{values:string[];add:string;min?:number;render:(n:number)=>ReactNode;apply:(ids:number[])=>void}){
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:5}}),useSensor(KeyboardSensor,{coordinateGetter:sortableKeyboardCoordinates}));
  const ids=values.map((_,i)=>i);
  const ctx=useGuidance();
  const offset=ctx?.step.exercise?.type==="judgment"?2:0;
  const keys=ids.map(n=>ctx?.config.rules[n+offset]?.id??"item-"+n);
  const move=(from:number,to:number)=>apply(arrayMove(ids,from,to));
  return <div className="me-options"><DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({active,over})=>{
    if(over&&over.id!==active.id)move(keys.indexOf(String(active.id)),keys.indexOf(String(over.id)));
  }}><SortableContext items={keys} strategy={verticalListSortingStrategy}>
    {ids.map(n=><Row key={keys[n]} id={keys[n]} ruleIndex={n+offset} index={n} count={ids.length} move={to=>move(n,to)} remove={ids.length>min?()=>apply(ids.filter(i=>i!==n)):undefined}>{render(n)}</Row>)}
  </SortableContext></DndContext>
  <Button variant="ghost" size="32" icon={<Plus size={16}/>} onClick={()=>apply([...ids,-1])}>添加{add}</Button></div>;
}
const patch=(values:string[],index:number,value:string)=>values.map((s,i)=>i===index?value:s);
function Choices({data,set,reason=false}:{data:Extract<MicroInteraction,{type:"choice"|"multiple-choice"}>;set:(data:Extract<MicroInteraction,{type:"choice"|"multiple-choice"}>,ids?:number[])=>void;reason?:boolean}){
  const name=reason?"理由":"选项";
  const single=data.type==="choice";
  const selected=single?[data.correctIndex]:data.correctIndexes;
  return <>{!reason&&<div className="me-between"><strong>{name}</strong><small>{single?"点选正确"+name:"勾选所有正确项"}</small></div>}
    <Rows values={data.options} add={name} apply={ids=>{
      const options=ids.map(n=>data.options[n]??"");
      set(single?{...data,options,correctIndex:data.correctIndex<0?-1:ids.indexOf(data.correctIndex)}:
        {...data,options,correctIndexes:ids.flatMap((old,index)=>selected.includes(old)?[index]:[])},ids);
    }} render={n=><>
      <input type={single?"radio":"checkbox"} name={single?name:undefined} aria-label={"设为正确"+name+(n+1)}
        checked={selected.includes(n)} onChange={e=>set(single?{...data,correctIndex:n}:{...data,correctIndexes:e.target.checked?[...selected,n]:selected.filter(x=>x!==n)})}/>
      <span>{String.fromCharCode(65+n)}</span>
      <input aria-label={name+(n+1)} placeholder={"输入"+name+"…"} value={data.options[n]} onChange={e=>set({...data,options:patch(data.options,n,e.target.value)})}/>
      {selected.includes(n)&&<small className="me-key">正确答案</small>}
    </>}/></>;
}
function Rubric({value,update}:{value:ReturnType<typeof rubric>;update:(r:ReturnType<typeof rubric>,ids?:number[])=>void}){
  return <><label>参考回答<textarea rows={3} value={value.reference} placeholder="写下供答后对照的回答…" onChange={e=>update({...value,reference:e.target.value})}/></label>
    <strong>评价要点</strong>
    <Rows values={value.criteria} min={1} add="要点" apply={ids=>update({...value,criteria:ids.map(n=>value.criteria[n]??"")},ids)}
      render={n=><input aria-label={"评价要点"+(n+1)} placeholder="一项可核对的要点…" value={value.criteria[n]} onChange={e=>update({...value,criteria:patch(value.criteria,n,e.target.value)})}/>}/>
    <p className="me-note">学生作答后可对照参考回答和要点。</p></>;
}
function Body({label,value,set}:{label:string;value:MicroStep["body"]|undefined;set:(s:string)=>void}){
  return value && typeof value!=="string"?<div>{label}<RichTextContent body={value}/></div>:<label>{label}
    <textarea rows={2} value={typeof value==="string"?value:""} onChange={e=>set(e.target.value)} placeholder={"填写"+label+"…"}/></label>;
}
export function ExerciseFields({step,onChange}:{step:Exercise;onChange:(value:Exercise)=>void}){
  const d=step.interaction,x=step.exercise;
  const cfg=useGuidance()?.config??step.scoring;
  function change(next:Exercise,ids?:number[],offset=0){
    if(!cfg||!ids){onChange(next);return;}
    const rules=cfg.rules;
    const moved=ids.map(i=>i<0?{id:newId("rule"),note:""}:rules[offset+i]);
    onChange({...next,scoring:{...cfg,rules:[...rules.slice(0,offset),...moved]}});
  }
  const set=(interaction:MicroInteraction,ids?:number[])=>change({...step,interaction},ids);
  const reason=(value:ReturnType<typeof choice>|ReturnType<typeof rubric>,ids?:number[])=>{
    const switched=x?.type==="judgment"&&("reference" in x.reason)!==("reference" in value);
    const order=switched?("reference" in value?value.criteria:value.options).map(()=>-1):ids;
    change({...step,exercise:{type:"judgment",reason:value}},order,2);
  };
  function settings(){
    if(x?.type==="scenario")return <Rubric value={x} update={(r,ids)=>change({...step,exercise:{...x,...r}},ids)}/>;
    if(!d)return null;
    if(x?.type==="judgment"&&d.type==="choice"){
      const open="reference" in x.reason;
      return <><strong>正确判断</strong><div className="me-grid">{d.options.map((t,n)=><div className="me-option" key={t}><GuidedRow index={n}><label><input type="radio" name="truth" checked={d.correctIndex===n} onChange={()=>set({...d,correctIndex:n})}/> {t}</label></GuidedRow></div>)}</div>
        <div className="me-between"><strong>理由</strong><SegmentedControl label="理由方式" value={open?"text":"pick"} options={[{value:"pick",label:"选择理由"},{value:"text",label:"填写理由"}]} onChange={t=>{if((t==="text")!==open)reason(t==="text"?rubric():choice());}}/></div>
        {"reference" in x.reason?<Rubric value={x.reason} update={reason}/>:<Choices data={x.reason} reason set={(value,ids)=>{if(value.type==="choice")reason(value,ids);}}/>}</>;
    }
    if(d.type==="choice"||d.type==="multiple-choice")return <Choices data={d} set={set}/>;
    if(x?.type==="pair"&&d.type==="categorize"){
      const update=(items:typeof d.items,categories:string[],ids?:number[])=>set({...d,items,categories,correctCategories:categories},ids);
      return <><div className="me-between"><strong>正确配对</strong><small>每行一对，试做时打乱右侧</small></div>
        <Rows values={d.categories} add="一对" apply={ids=>update(ids.map(n=>d.items[n]??{id:newId("pair"),label:""}),ids.map(n=>d.correctCategories[n]??""),ids)}
          render={n=><div className="me-pair"><input aria-label={"左项"+(n+1)} value={d.items[n].label} placeholder="左项…" onChange={e=>update(d.items.map((item,k)=>k===n?{...item,label:e.target.value}:item),d.correctCategories)}/>
          <ArrowRight size={16}/><input aria-label={"右项"+(n+1)} placeholder="对应内容…" value={d.correctCategories[n]} onChange={e=>update(d.items,patch(d.correctCategories,n,e.target.value))}/></div>}/></>;
    }
    if(d.type==="ordering"||d.type==="mini-workflow"||d.type==="fill-blank"){
      const fill=d.type==="fill-blank";
      const items=fill?d.answers:d.correctOrder;
      const update=(values:string[],ids?:number[])=>set(fill?{...d,answers:values}:d.type==="ordering"?{...d,items:values,correctOrder:values}:{...d,nodes:values,correctOrder:values},ids);
      return <><strong>{fill?"可接受答案":"正确顺序"}</strong>
      <Rows add={fill?"答案":"步骤"} values={items} min={fill?1:2} apply={ids=>update(ids.map(n=>items[n]??""),ids)} render={n=><><span>{n+1}</span>
        <input value={items[n]} placeholder="输入内容…" aria-label={(fill?"答案":"步骤")+(n+1)} onChange={e=>update(patch(items,n,e.target.value))}/></>}/>
        {fill&&<label><input type="checkbox" checked={d.caseSensitive??false} onChange={e=>set({...d,caseSensitive:e.target.checked})}/>区分大小写</label>}</>;
    }
    if(d.type==="trace")return <><strong>选中出错的步骤</strong><Rows add="步骤" values={d.steps.map(s=>s.label)} apply={ids=>set({...d,steps:ids.map(n=>d.steps[n]??{id:newId("trace"),label:""})})}
      render={n=><><input type="radio" name="trace" aria-label={"出错步骤"+(n+1)} checked={d.correctStepId===d.steps[n].id} onChange={()=>set({...d,correctStepId:d.steps[n].id})}/>
        <input value={d.steps[n].label} aria-label={"步骤"+(n+1)} onChange={e=>set({...d,steps:d.steps.map((s,k)=>k===n?{...s,label:e.target.value}:s)})}/></>}/></>;
    if(d.type==="h5p")return <><label>已导入的内容编号<input value={d.contentRef} onChange={e=>set({...d,contentRef:e.target.value})}/></label>
      <label>完成条件<select value={d.completionPolicy} onChange={e=>set({...d,completionPolicy:e.target.value==="passed"?"passed":"completed"})}><option value="passed">通过后完成</option><option value="completed">完成即通过</option></select></label></>;
    return <small>保留原互动设置，可在试做中查看。</small>;
  }
  return <div className="me-fields">
    <Body label={d||x?"题目":"内容"} value={step.body} set={body=>onChange({...step,body})}/>
    {settings()}
    {d&&!cfg&&<details className="me-feedback"><summary>学生可见的答题反馈</summary><div className="me-grid"><Body label="答对后显示" value={step.successFeedback} set={successFeedback=>onChange({...step,successFeedback})}/>
      <Body label="答错后提示" value={step.retryFeedback} set={retryFeedback=>onChange({...step,retryFeedback})}/></div></details>}
  </div>;
}
