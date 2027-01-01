import {useDraggable,useDroppable} from "@dnd-kit/core";
import {type ReactNode,useLayoutEffect,useRef} from "react";
import { ChevronDown, CircleDot, ListChecks, ArrowDownWideNarrow, SquareCheck, Columns2, MessageSquareText, GripVertical, Plus, Search, Settings2, BookOpen, MessagesSquare, NotebookText } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type {MicroLearningPath} from "@/features/learning/micro/microLearning";
import {exerciseKinds,exerciseLabels,labelFor,type Exercise,type ExerciseKind} from "./exerciseDraft";

const icons=[CircleDot,SquareCheck,ListChecks,Columns2,ArrowDownWideNarrow,MessageSquareText,BookOpen,MessagesSquare,NotebookText];
function Tile({type,add}:{type:ExerciseKind;add:(type:ExerciseKind)=>void}){
  const {listeners,attributes,setNodeRef,isDragging}=useDraggable({id:"add:"+type});
  const Icon=icons[exerciseKinds.indexOf(type)]??Plus;
  return <button ref={setNodeRef} type="button" {...attributes} {...listeners} className="me-tile" data-lift={isDragging} onClick={()=>add(type)}>
    <Icon size={20}/>{exerciseLabels[type]}</button>;
}
export function ExercisePalette({add,extended}:{add:(t:ExerciseKind)=>void;extended:boolean}){
  const tiles=exerciseKinds.map(t=>!extended&&["judgment","scenario","pair"].includes(t)?null:<Tile key={t} type={t} add={add}/>);
  return <div className="me-bank"><h3>添加内容</h3><small>点击插入当前题后，或拖到目录。</small>
    <div className="me-grid">{tiles.slice(0,6)}</div>
    <h3>讲解与反馈</h3>{tiles.slice(6,9)}
    <details><summary>更多题型</summary>{tiles.slice(9)}</details>
  </div>;
}
export function DropSlot({group,index,children}:{group:string;index:number;children?:ReactNode}){
  const {setNodeRef,isOver}=useDroppable({id:group+":"+index,data:{group,index}});
  return <div className="me-drop" data-over={isOver} ref={setNodeRef}>{children}</div>;
}
function Item({step,index,selected,bulk,checked,check,select}:{step:Exercise;index:number;selected:boolean;bulk:boolean;checked:boolean;check:()=>void;select:()=>void}){
  const {listeners,attributes,setNodeRef,isDragging}=useDraggable({id:step.id});
  const row=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(selected)row.current?.scrollIntoView({block:"nearest"});
  },[selected,index]);
  return <div ref={row} className="me-item" data-lift={isDragging} data-active={selected||checked}>
    <button type="button" className="me-grip" ref={setNodeRef} {...attributes} {...listeners} aria-label={"拖动第 "+index+" 题"}><GripVertical size={16}/></button>
    {bulk&&<input type="checkbox" aria-label={"选择第 "+index+" 题"} checked={checked} onChange={check}/>}
    <button className="me-name" type="button" onClick={select} aria-current={selected?"step":undefined}>
      <b>{index}</b><span>{bulk&&typeof step.body==="string"&&step.body||step.title||"未命名题目"}</span><small>{labelFor(step)}</small>
    </button>
  </div>;
}
export function ExerciseList({path,active,choose,bulk,toggle,query,search,checked,check,collapsed,fold,addGroup,settings}:{
  path:MicroLearningPath;active:string;choose:(id:string)=>void;bulk:boolean;toggle:()=>void;
  query:string;search:(q:string)=>void;checked:string[];check:(id:string)=>void;collapsed:string[];fold:(id:string)=>void;
  addGroup:()=>void;settings:(id:string)=>void;
}){
  const all=path.units.flatMap(u=>u.steps);
  return <div className="me-list">
    <div className="me-between"><h3>{bulk?"整理题目":"题目目录"}</h3><Button variant="ghost" size="32" onClick={toggle}>{bulk?"返回编辑":"整理题目"}</Button></div>
    <div className="me-search"><Search size={15}/><input type="search" placeholder="搜索题目…" aria-label="搜索题目" value={query} onChange={e=>search(e.target.value)}/></div>
    <small>{path.units.length} 组 · 共 {all.length} 题</small>
    {path.units.map((u,idx)=>{
      const hidden=collapsed.includes(u.id)&&!query;
      return <section key={u.id}>
        <div className="me-between"><button type="button" aria-expanded={!hidden} onClick={()=>fold(u.id)}>
          <ChevronDown size={15}/><span>{u.title||"未命名分组"}</span></button>
          <Button size="32" variant="icon" aria-label={"第 "+(idx+1)+" 组设置"} icon={<Settings2 size={15}/>} onClick={()=>settings(u.id)}/></div>
        {!hidden&&u.steps.map((s,i)=>[s.title,s.body,labelFor(s),u.title].join(" ").includes(query.trim())&&
          <DropSlot key={s.id} group={u.id} index={i}><Item step={s} index={all.indexOf(s)+1} checked={checked.includes(s.id)}
            check={()=>check(s.id)} selected={s.id===active&&!bulk} bulk={bulk} select={()=>choose(s.id)}/></DropSlot>)}
        <DropSlot group={u.id} index={u.steps.length}>{!u.steps.length&&<small>拖入题目，或点击题型添加</small>}</DropSlot>
      </section>;
    })}
    <Button size="32" icon={<Plus size={16}/>} onClick={addGroup}>添加分组</Button>
    <Button variant="ghost" size="32" icon={<Settings2 size={16}/>} onClick={()=>settings(path.id)}>整套设置</Button>
    <small>{path.required?"必修":"选修"} · 预计 {path.estimatedMinutes} 分钟</small>
  </div>;
}
