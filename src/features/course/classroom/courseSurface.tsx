import {useLocation,useSearchParams} from "react-router-dom";
import type {OutputConnection} from "../learningPoints/outputConnections";
import type {ClassCourseMap} from "./courseMap";
import {courseViewState} from "./editorView";

import {coursePlacements} from "./coursePlacements";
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
    }}>{[place.chapterTitle,place.lessonTitle,place.node.title].filter(Boolean).join(" · ")}</button>)}</section>;
}

function setLocation(params:URLSearchParams,id?:string,place?:ChapterLocation){
  for(const key of ["point","chapter","lesson","position"])params.delete(key);
  if(id)params.set("point",id);
  if(place)for(const [key,value] of Object.entries(locationParams(place)))params.set(key,value);
}
export function selectPlacement(params:URLSearchParams,map:ClassCourseMap,id?:string,place?:ChapterLocation){
  if(!id || place)return setLocation(params,id,place);
  const prior=courseLocation(map,params).selected;
  if(prior?.node.id===id)return setLocation(params,id,prior);
  const matches=coursePlacements(map).filter(row=>row.node.id===id);
  const same=matches.filter(row=>row.chapterId===(prior?.chapterId??params.get("chapter")));
  const current=same.length?same:matches;
  setLocation(params,id,current.length===1?current[0]:same.length?{chapterId:same[0].chapterId}:undefined);
}

export function OutputViewButton({links,loading,error}:{links?:readonly OutputConnection[];loading?:boolean;error?:string}){
  const [params,set]=useSearchParams();
  const location=useLocation();
  if(courseViewState(params,"tree")!=="tree")return null;
  const open=params.get("connections")==="output";
  return <><button type="button" aria-pressed={open} onClick={()=>{
    const next=new URLSearchParams(params);
    if(open)next.delete("connections");else next.set("connections","output");
    set(next,{replace:true,state:location.state});
  }}>{open?"返回学习关系":"查看成果关系"}</button>
    {open && <small role="status">{error || (loading?"正在读取引用…":links?.length?links.length+" 项成果引用":"暂无已保存的成果引用")}</small>}
  </>;
}

export function PointConnections({map,id,links}:{map:ClassCourseMap;id:string;links?:readonly OutputConnection[]}){
  const names=new Map(map.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>[t.id,t.title] as const))));
  return <>{links?.filter(link=>link.source===id || link.target===id).map(link=>
    <p key={JSON.stringify(link)}>{names.get(link.sourceTask)} → {names.get(link.targetTask)} · {
      link.basis==="text"?"文字引用":link.basis==="local_run"?"本机运行记录":"工作流副本"}</p>)}</>;
}
