import { useState } from "react";
import { ArrowRight, LockKeyhole, Plus, Search, ArrowLeftRight, Unlink } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { validateDependencyAddition, type CourseAuthoringDraftState } from "../authoring/courseAuthoringDraft";
import type { ClassCourseMap, CourseMapRelation, CourseMapNode } from "./courseMap";
import "./learningOrder.css";

export type Connection = { from:string; to:string; id?:string; condition?:string };
type Edge=CourseAuthoringDraftState["addedDependencies"][number];
const conditionOf=(r:CourseMapRelation)=>r.strength==="soft"?"soft":r.condition?.kind==="accepted"?"task:"+r.condition.taskId:r.condition?.kind??"completed";

export function connectionIssue(map:ClassCourseMap, edit:Connection) {
  const nodes=map.chapters.flatMap(c=>c.nodes.map(n=>n.id));
  const edges=(map.relations??[]).filter(e=>e.id!==edit.id);
  const {from,to}=edit;
  const result=validateDependencyAddition(nodes,edges,from,to);
  if(!result.valid)return {self:"请选择其他学习点",cycle:"会形成学习循环",duplicate:"已有这条关系","missing-node":"学习点已变更"}[result.reason];
  const chapter=(id:string)=>map.chapters.find(c=>c.nodes.some(n=>n.id===id))?.id;
  const a=chapter(from),b=chapter(to);
  if(a && b && a!==b) {
    const links=edges.flatMap(e=>{
      const source=chapter(e.source),target=chapter(e.target);
      return source && target && source!==target?[{source,target}]:[];
    });
    const check=validateDependencyAddition(map.chapters.map(c=>c.id),links,a,b);
    if(!check.valid && check.reason==="cycle")return "会形成章节循环";
  }
}
function Conditions({source,value,onChange,labels}:{source:CourseMapNode;value:string;onChange:(s:string)=>void;labels:ReadonlyMap<string,string>}) {
  return <label className="lo-condition">开始条件
    <select value={value} onChange={e=>onChange(e.target.value)}>
      <option value="completed">完成「{source.title}」</option>
      <option value="mastered">掌握「{source.title}」</option>
      {source.tasks.map(t=><option key={t.id} value={"task:"+t.id}>实践通过 · {labels.get(t.id)??t.title}</option>)}
      <option value="soft">建议先学，不限制进入</option>
    </select>
  </label>;
}
export function LearningOrder({map,node,labels,links,edit,change,busy,onSave,onRemove}:{
  map:ClassCourseMap;node:string;labels:ReadonlyMap<string,string>;links:Edge[];
  edit?:Connection;change:(value?:Connection)=>void;busy:boolean;
  onSave:(edge:Edge)=>Promise<boolean|undefined>;onRemove:(edge:CourseMapRelation)=>void;
}){
  const [q,query]=useState("");
  const list=map.chapters.flatMap(c=>c.nodes);
  const get=(id:string)=>list.find(n=>n.id===id)!;
  const title=(id:string)=>get(id)?.title;
  const order=(id:string)=>list.findIndex(n=>n.id===id)+1;
  const chapter=(id:string)=>map.chapters.findIndex(c=>c.nodes.some(n=>n.id===id))+1;
  const relations=map.relations??[];
  const own=(id:string)=>links.find(e=>e.id===id && e.relation==="prerequisite");
  function start(next?:Connection){query("");change(next);}
  if(edit){
    const {from,to,id,condition="completed"}=edit;
    const previous=relations.find(r=>r.id===id);
    const flipped=previous && previous.source!==from;
    const backward=order(from)>order(to);
    const issue=from && to ? connectionIssue(map,edit):"";
    const invalidTask=condition.startsWith("task:")&&!get(from)?.tasks.some(t=>t.id===condition.slice(5));
    const confirm=async()=>{
      if(!from||!to||issue||invalidTask||busy||(id&&!own(id)))return;
      const edge:Edge={reason:"课程先修",...(id?own(id):{}),id:id??"draft-edge-"+crypto.randomUUID(),source:from,target:to,relation:"prerequisite",
        strength:condition==="soft"?"soft":"hard",condition:condition==="soft"?undefined:condition.startsWith("task:")?
          {kind:"accepted",taskId:condition.slice(5)}:{kind:condition==="mastered"?"mastered":"completed"}};
      if(await onSave(edge))start();
    };
    return <fieldset className="lo-form" disabled={busy}>
      <h3>{id?"调整学习顺序":!from?"添加前置":!to?"添加后续":"确认学习顺序"}</h3>
      {!from||!to?<><label className="lo-search"><Search size={16}/><input type="search" aria-label="搜索章节或学习点" placeholder="搜索章节或学习点…" value={q} onChange={e=>query(e.target.value)}/></label>
        <div className="lo-results">{map.chapters.map((c,index)=>{
          const items=c.nodes.filter(n=>n.id!==node && (c.title+n.title).includes(q.trim()));
          return !items.length?null:<section key={c.id}><strong>第 {index+1} 章 · {c.title}</strong>
            {items.map(n=>{
              const next={from:from||n.id,to:to||n.id};
              const reason=connectionIssue(map,next);
              return <Button key={n.id} variant="ghost" disabled={!!reason} onClick={()=>start(next)}>{n.title}{reason&&<small>{reason}</small>}</Button>;
            })}</section>;
        })}</div></>:<>
        {previous&&<small>当前顺序　{title(previous.source)} → {title(previous.target)}</small>}
        <div className="lo-pair"><b>{title(from)}</b><ArrowRight size={17}/><b>{title(to)}</b></div>
        {backward&&<p className="lo-warn">{chapter(from)!==chapter(to)?`从第 ${chapter(from)} 章指向第 ${chapter(to)} 章`:"与本章排列顺序相反"}，请确认是否先学「{title(from)}」。</p>}
        {issue?<p role="alert">{issue}</p>:<>
        <Conditions source={get(from)} labels={labels} value={condition} onChange={condition=>change({...edit,condition})}/>
        <small>{invalidTask?"原实践已移除，请重新选择条件。":condition==="soft"?"学生可自由进入后续学习点。":"满足条件后，才可开始「"+title(to)+"」。"}</small></>}
        <Button variant="ghost" size="32" icon={<ArrowLeftRight size={16}/>} onClick={()=>start({id,from:to,to:from,condition:previous?.source===to?conditionOf(previous):"completed"})}>交换方向</Button>
      </>}
      <div className="lo-bar"><Button onClick={()=>start()}>取消</Button>
      {from&&to&&<Button variant="primary" disabled={!!issue||invalidTask} onClick={()=>void confirm()}>{flipped?"确认交换方向":id?"保存条件":"确认添加"}</Button>}</div>
      {previous && own(previous.id)&&<Button variant="ghost" className="cw-destructive" icon={<Unlink size={16}/>} onClick={()=>onRemove(previous)}>解除前置</Button>}
    </fieldset>;
  }
  return <div className="lo-form">{[true,false].map(before=>{
    const rows=relations.filter(r=>before?r.target===node:r.source===node);
    return <section key={String(before)}>
      <div className="lo-bar"><h3>{before?"开始前要学":"接下来可学"}</h3>
      <Button variant="ghost" size="32" disabled={busy} icon={<Plus size={15}/>} onClick={()=>start({from:before?"":node,to:before?node:""})}>{before?"添加前置":"添加后续"}</Button></div>
      {!rows.length&&<small>{before?"没有前置要求":"还没有后续学习点"}</small>}
      {rows.map(r=>{
        const other=before?r.source:r.target;
        const c=r.condition;
        return <div key={r.id} className="lo-row">
          <div className="lo-bar"><strong><span>{order(other)}</span>{title(other)}</strong>
          {own(r.id)?<Button size="32" variant="ghost" disabled={busy} onClick={()=>start({id:r.id,from:r.source,to:r.target,condition:conditionOf(r)})}>调整</Button>:<small title="创建副本后可修改"><LockKeyhole size={13}/>原课程</small>}</div>
          <small>{r.strength==="soft"?"建议先学，不限制进入":c?.kind==="accepted"?"实践通过 · "+(labels.get(c.taskId)??"请核对任务"):(c?.kind==="mastered"?"掌握":"完成")+"「"+title(r.source)+"」后开放"}</small>
        </div>;
      })}
    </section>;
  })}</div>;
}
