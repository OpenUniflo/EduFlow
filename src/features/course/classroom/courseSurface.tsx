import {startTransition,useOptimistic} from "react";
import {flushSync} from "react-dom";
import {useLocation,useNavigate,useSearchParams} from "react-router-dom";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import {outputProjection,type OutputSummary,type OutputVersion} from "../learningPoints/outputConnections";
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

type Relations = ReturnType<typeof outputProjection>;

export function relationView(map:ClassCourseMap, summary?:OutputSummary){
  const projection=outputProjection(map,summary);
  const counts=new Map<string,number>();
  if(summary)for(const [id,task] of projection.tasks)counts.set(id,task.versions.length);
  return {...projection,counts};
}

/** Share the pending layer with cards, edges, details and the switch. Once
 * navigation commits, the URL owns it again (including Back and reload). */
export function useRelationLayer(params:URLSearchParams) {
  const location=useLocation();
  const navigate=useNavigate();
  const [output,show]=useOptimistic(params.get("connections")==="output");
  function change(value:boolean) {
    if(value===output)return;
    const next=new URLSearchParams(params);
    if(value)next.set("connections","output");else next.delete("connections");
    // App's nested <Routes> can defer the router update even with flushSync
    // on navigation. Commit the visual intent before another animation frame.
    flushSync(()=>startTransition(()=>{
      show(value);
      void navigate({search:next.toString(),hash:location.hash},{state:location.state,preventScrollReset:true});
    }));
  }
  return {output,change};
}

export function RelationSwitch({layer,relations,issue,retry,simulation}:{
  layer:ReturnType<typeof useRelationLayer>;
  relations:Relations;issue?:string;retry?:()=>void;simulation?:boolean;
}){
  const [params]=useSearchParams();
  if(courseViewState(params,"tree")!=="tree")return null;
  const open=layer.output;
  const count=relations.details.length;
  const ambiguous=relations.unresolved.length;
  const status=simulation?"只读模拟 · 不读取学生成果":issue ||
    (count ? count+" 项引用"+(ambiguous?" · "+ambiguous+" 项待定位":"") : "暂无已保存的成果引用");
  return <div className="cw-relation-switch">
    <SegmentedControl label="课程关系" value={open?"output":"learning"}
      options={[{value:"learning",label:"学习关系"},{value:"output",label:"成果关系"}]}
      onChange={value=>layer.change(value==="output")}/>
    {open && <small role="status">{status}{retry && <button type="button" onClick={retry}>重试</button>}</small>}
  </div>;
}

function versionLabel(version:OutputVersion) {
  return (version.outputId.startsWith("@input/")?"自行提供":version.outputId)+" · v"+version.version;
}

/** Resolve the other endpoint through the same authorized course locations as the tree. */
export function TaskOutputs({id,relations,map,inspect,issue}:{
  id:string;relations:Relations;map:ClassCourseMap;issue?:string;
  inspect:(id:string,place?:ChapterLocation)=>void;
}){
  if(issue)return null;
  const versions=relations.tasks.get(id)?.versions;
  if(!versions?.length)return <small>尚无已保留的成果</small>;
  const places=coursePlacements(map);
  return <div className="cr-outputs">{versions.map(version=>{
    const refs=relations.details.filter(link=>link.source.id===version.id || link.target.id===version.id);
    return <details key={version.id}>
      <summary>{versionLabel(version)} · {refs.length?refs.length+" 项引用":"暂无引用"}</summary>
      <small>{version.roundNumber!=null && "第 "+version.roundNumber+" 轮 · "}
        {new Date(version.createdAt).toLocaleString()}</small>
      {refs.map(link=>{
        const incoming=link.target.id===version.id;
        const other=incoming?link.source:link.target;
        const views=incoming?link.sourceViews:link.targetViews;
        const targets=places.filter(place=>views.includes(place.viewId));
        return <div key={JSON.stringify([link.target.id,link.input,link.source.id])}>
          <p>{incoming?"来源":"用于"} · {relations.tasks.get(other.taskId)?.title} · {versionLabel(other)}</p>
          <small>{link.input} · {link.basis==="text"?"文字引用":link.basis==="local_run"?"本机运行记录":"工作流副本"}</small>
          {targets.length!==1 && <p>{targets.length?"请选择学习位置":"暂时无法定位"}</p>}
          {targets.map(place=><button type="button" className="cr-link" key={place.viewId}
            onClick={()=>inspect(place.node.id,place)}>
            {[place.chapterTitle,place.lessonTitle,place.node.title].filter(Boolean).join(" · ")}</button>)}
        </div>;
      })}
    </details>;
  })}</div>;
}
