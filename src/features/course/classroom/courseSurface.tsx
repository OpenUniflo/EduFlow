import {useCourseNavigation} from "../pages/useCourseNavigation";
import {Flag, Waypoints} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {useLocation,useSearchParams} from "react-router-dom";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import type {ClassCourseMap} from "./courseMap";

import {coursePositionLabel} from "./labels";
import {coursePlacements,type CoursePlacement} from "./coursePlacements";
import {locationParams,matchesLocation,type ChapterLocation} from "@/shared/learning/courseLocations";

/** A URL fixes the placement, never grants access. Only examine the authorized map. */
export function courseLocation(map:ClassCourseMap,params:URLSearchParams,chapter?:string) {
  const focus=params.get("point")??params.get("focus")??params.get("node");
  const key=focus?.replace(/^(knowledge|chapter|point):/,"");
  const task=focus?.startsWith("assignment:")?focus.slice(11):params.get("station")?.replace(/^assignment:/,"");
  const requested={chapterId:params.get("chapter")??chapter,lessonId:params.get("lesson")??undefined,
    positionId:params.get("position")??undefined};
  const all=coursePlacements(map);
  const scoped=all.filter(place=>matchesLocation(place,requested));
  const direct=!!focus?.startsWith("chapter:");
  const point=task && focus?.startsWith("assignment:")?undefined:key;
  const byTitle=point && !all.some(place=>place.node.id===point);
  let matches=scoped.filter(({node,chapter:section})=>
    (task===undefined || node.tasks.some(t=>t.id===task)) &&
    (point===undefined || (direct?section.id===point:node.id===point || byTitle && node.title===point)));
  const blank=focus===null && task===undefined && !requested.chapterId &&
    requested.lessonId===undefined && requested.positionId===undefined;
  if(blank)matches=[];
  // A chapter link opens that chapter. A stale point link cannot fall back
  // to a similarly named chapter or to an arbitrary occurrence of a point.
  if(direct || focus===null && !task && requested.chapterId && !requested.lessonId && !requested.positionId)
    matches=matches.slice(0,1);
  const selected=matches.length===1?matches[0]:undefined;
  return {point:selected?.node,chapterId:selected?.chapterId,selected,
    choices:matches.length>1?matches:[],missing:!blank && !matches.length};
}

export function courseSelection(...args:Parameters<typeof courseLocation>){return courseLocation(...args).point;}

export function PlacementChoice({selection}:{selection:ReturnType<typeof courseLocation>}){
  const [params,setParams]=useSearchParams();
  const location=useLocation();
  if(selection.missing)return <p role="alert">当前位置不可用，请在课程中重新选择。</p>;
  return <section><h3>请选择章节</h3>{selection.choices.map(place=>
    <button key={place.viewId} onClick={()=>{
      const next=new URLSearchParams(params);
      setLocation(next,place.node.id,place);
      next.delete("station");
      setParams(next,{state:location.state});
    }}>{coursePositionLabel(place.chapterTitle, place.lessonTitle, place.node.title)}</button>)}</section>;
}

function setLocation(params:URLSearchParams,id?:string,place?:ChapterLocation){
  for(const key of ["point","chapter","lesson","position"])params.delete(key);
  if(id)params.set("point",id);
  if(place)for(const [key,value] of Object.entries(locationParams(place)))params.set(key,value);
}
export function selectPlacement(params:URLSearchParams,map:ClassCourseMap,id?:string,place?:ChapterLocation,milestone?:string){
  if(milestone)params.set("milestone",milestone);else params.delete("milestone");
  if(!id || place)return setLocation(params,id,place);
  const prior=courseLocation(map,params).selected;
  if(prior?.node.id===id)return setLocation(params,id,prior);
  const matches=coursePlacements(map).filter(row=>row.node.id===id);
  const same=matches.filter(row=>row.chapterId===(prior?.chapterId??params.get("chapter")));
  const current=same.length?same:matches;
  setLocation(params,id,current.length===1?current[0]:same.length?{chapterId:same[0].chapterId}:undefined);
}

export type MilestoneLink = {source:string;target:string};
export type Relations = ReturnType<typeof relationView>;
type MilestoneCard = {id:string; title:string; task:string; place:CoursePlacement};

// Use the same first visible occurrence and task order as the flag editor.
// A repeated placement is still individually addressable in 学习顺序.
export function relationView(map:ClassCourseMap, marks?:ReadonlyMap<string,string>,
  plan:readonly MilestoneLink[]=[], options:{
    states?:ReadonlyMap<string,string>;chain?:string;selected?:string;
  }={}){
  const cards=new Map<string,MilestoneCard>();
  if(marks?.size)for(const place of coursePlacements(map)){
    for(const task of place.node.tasks){
      const id=task.id;
      if(!marks.has(id) || cards.has(id) || (options.states && !options.states.has(id)))continue;
      cards.set(id,{id,title:marks.get(id)?.trim() || task.title,task:task.title,place});
    }
  }
  const links=plan.filter(({source,target})=>source!==target && cards.has(source) && cards.has(target));
  const chain=options.chain && cards.has(options.chain) ? options.chain : undefined;
  // Tracing hides unrelated targets without packing the remaining rows again.
  const visible=new Set(chain?[chain]:cards.keys());
  if(chain){
    // A chain includes both sides of a fork or join. Only visible, explicitly
    // linked tasks can be visited. The directions of the rendered edges stay intact.
    const neighbors=new Map<string,string[]>();
    for(const {source,target} of links){
      for(const [from,to] of [[source,target],[target,source]]){
        const group=neighbors.get(from)??[];
        group.push(to);
        neighbors.set(from,group);
      }
    }
    for(const id of visible)for(const next of neighbors.get(id)??[])visible.add(next);
  }
  const selected=options.selected && visible.has(options.selected)?options.selected:undefined;
  const structure=JSON.stringify({slots:[...cards.values()].map(c=>[c.id,c.place.chapterId]),links});
  return {available:marks!==undefined,cards,structure,links:links.filter(edge=>visible.has(edge.source)&&visible.has(edge.target)),visible,chain,selected};
}

/** Share the pending layer with cards, edges, details and the switch. Once
 * navigation commits, the URL owns it again (including Back and reload). */
export function useRelationLayer(current:URLSearchParams) {
  const [params,update]=useCourseNavigation(current);
  const progress=["milestones","output"].includes(params.get("connections")??"");
  function trace(id?:string){
    const next=new URLSearchParams(params);
    if(id)next.set("chain",id);else next.delete("chain");
    update(next);
  }
  function change(value:boolean) {
    if(value===progress)return;
    const next=new URLSearchParams(params);
    next.delete("chain");
    next.delete("layer");
    next.delete("milestone");
    if(next.has("node") && !next.has("student")){
      next.delete("tasks");
      next.delete("task");
    }
    if(value)next.set("connections","milestones");else next.delete("connections");
    update(next);
  }
  return {params,progress,change,trace,selected:progress ? params.get("milestone")??undefined : undefined,chain:progress ? params.get("chain")??undefined : undefined};
}

export function TaskChain({relations,id,trace}:{relations:Relations;id?:string;trace:(id?:string)=>void}){
  const names=(incoming:boolean)=>[...new Set(relations.links.flatMap(link=>{
    if((incoming?link.target:link.source)!==id)return [];
    return relations.cards.get(incoming?link.source:link.target)?.title??[];
  }))].join("、");
  const before=id && names(true),after=id && names(false);
  if(id && !before && !after)return null;
  return <>
    {before && <small className="cw-chain-neighbor">上一阶段 · {before}</small>}
    {after && <small className="cw-chain-neighbor">下一阶段 · {after}</small>}
    {(!id || !relations.chain) && <Button variant="ghost" className="cw-trace" icon={<Waypoints size={15} aria-hidden/>} size="32"
    onClick={()=>trace(id)}>{id?"只看这条任务链":"全部里程碑"}</Button>}
  </>;
}

export function RelationSwitch({layer,relations}:{
  layer:ReturnType<typeof useRelationLayer>;
  relations:Relations;
}){
  return <div className="cw-relation-switch">
    <SegmentedControl sliding label="课程关系" value={layer.progress?"milestones":"learning"}
      options={[{value:"learning",label:"学习顺序",icon:<Waypoints size={16} aria-hidden/>},
        {value:"milestones",label:"里程碑进度",icon:<Flag size={16} aria-hidden/>}]}
      onChange={value=>layer.change(value==="milestones")}/>
    {layer.progress && (relations.chain || !relations.cards.size) && <div className="cw-milestone-caption">
      {relations.chain ? <TaskChain relations={relations} trace={layer.trace}/> :
        <span role="status">{relations.available?"本课程还没有里程碑":"里程碑暂未接入，仍可查看学习顺序"}</span>}
    </div>}
  </div>;
}
