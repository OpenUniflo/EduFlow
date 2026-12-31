import {startTransition,useLayoutEffect,useOptimistic,useRef,useState} from "react";
import {GitFork, Search, Waypoints, X} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import type {OutputContract} from "../learningPoints/outputContract";
import {flushSync} from "react-dom";
import {useLocation,useNavigate,useSearchParams} from "react-router-dom";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import {outputProjection,type OutputSummary,type OutputVersion} from "../learningPoints/outputConnections";
import type {ClassCourseMap} from "./courseMap";

import {coursePositionLabel} from "./labels";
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
    }}>{coursePositionLabel(place.chapterTitle, place.lessonTitle, place.node.title)}</button>)}</section>;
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

type Relations = ReturnType<typeof relationView>;

export function relationView(map:ClassCourseMap, summary?:OutputSummary,
  definitions:readonly {id:string;outputContract?:OutputContract}[]=[]){
  const projection=outputProjection(map,summary);
  const counts=new Map<string,number>();
  if(summary)for(const [id,task] of projection.tasks)counts.set(id,task.versions.length);
  // Names may be available to the author or in a platform edition. A
  // declaration is never proof that the learner saved or used a version.
  const expected = new Map(definitions.filter(task=>projection.tasks.has(task.id))
    .map(task=>[task.id,task.outputContract?.outputs ?? []]));
  return {...projection,counts,expected};
}

/** Share the pending layer with cards, edges, details and the switch. Once
 * navigation commits, the URL owns it again (including Back and reload). */
export function useRelationLayer(params:URLSearchParams) {
  const location=useLocation();
  const navigate=useNavigate();
  const [focus,locate]=useState<OutputVersion>();
  const [output,show]=useOptimistic(params.get("connections")==="output");
  function change(value:boolean) {
    if(value===output)return;
    locate(undefined);
    const next=new URLSearchParams(params);
    if(value)next.set("connections","output");else next.delete("connections");
    // App's nested <Routes> can defer the router update even with flushSync
    // on navigation. Commit the visual intent before another animation frame.
    flushSync(()=>startTransition(()=>{
      show(value);
      void navigate({search:next.toString(),hash:location.hash},{state:location.state,preventScrollReset:true});
    }));
  }
  return {output,change,focus,locate};
}

type RelationProps = {
  layer:ReturnType<typeof useRelationLayer>;
  relations:Relations;
  map:ClassCourseMap;
  inspect:(id:string,place?:ChapterLocation)=>void;
  issue?:string;
  retry?:()=>void;
  simulation?:boolean;
};

export function RelationSwitch(props:RelationProps){
  const {layer,relations,issue,retry,simulation}=props;
  const {key}=useLocation();
  const open=layer.output;
  const count=relations.details.length;
  const ambiguous=relations.unresolved.length;
  const status=simulation?"预期成果 · 只读模拟，不读取学生作品":issue ||
    (!relations.versions.length?"尚无已保存的成果":count ? count+" 项实际引用"+(ambiguous?" · "+ambiguous+" 项待定位":"") : "已保存，尚无引用");
  return <div className="cw-relation-switch">
    <SegmentedControl sliding label="课程关系" value={open?"output":"learning"}
      options={[{value:"learning",label:"学习关系",icon:<Waypoints size={16} aria-hidden/>},
        {value:"output",label:"成果关系",icon:<GitFork size={16} aria-hidden/>}]}
      onChange={value=>layer.change(value==="output")}/>
    {open && <div className="cw-output-caption">
      <span role="status">{status}</span>
      {retry && <Button size="32" onClick={retry}>重试</Button>}
      {!issue && (simulation || relations.versions.length > 0) && <OutputSearch key={key} {...props}/>}
    </div>}
  </div>;
}

// Keep transient search state inside the current output view. History
// navigation dismisses it without remounting the sliding layer switch.
function OutputSearch(props:RelationProps){
  const [searching,search]=useState(false);
  return <>
    <Button size="32" variant="ghost" icon={<Search size={14} aria-hidden/>}
      onClick={()=>search(true)}>{props.simulation?"查找预期成果":"查找成果"}</Button>
    {searching && <OutputLookup {...props} close={()=>search(false)}/>}
  </>;
}

function versionLabel(version:OutputVersion,relations:Relations) {
  const name=relations.expected.get(version.taskId)?.find(item=>item.id===version.outputId)?.name;
  return (version.outputId.startsWith("@input/")?"自行提供":name || version.outputId)+" · v"+version.version;
}

function OutputLookup({map,relations,simulation,layer,inspect,close}:RelationProps & {close:()=>void}) {
  const [query,setQuery]=useState("");
  const places=new Map(coursePlacements(map).map(place=>[place.viewId,place]));
  const rows=[...relations.tasks].flatMap(([id,task])=>{
    const entries:{key:string;name:string;version?:OutputVersion}[]=simulation
      ? (relations.expected.get(id)??[]).map(item=>({key:item.id,name:item.name}))
      : task.versions.map(version=>({key:version.id,name:versionLabel(version,relations),version}));
    // Show every authorized placement instead of guessing a chapter.
    return task.viewIds.flatMap(viewId=>{
      const place=places.get(viewId);
      if(!place)return [];
      const location=coursePositionLabel(place.chapterTitle, place.lessonTitle, place.node.title);
      return entries.map(entry=>({...entry,id,task:task.title,location,place}));
    });
  });
  const matches=rows.filter(row=>[row.name,row.task,row.location].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <ModalDialog className="cw-output-lookup" aria-labelledby="output-lookup-title" onDismiss={close}>
    <header className="ef-create-heading">
      <h2 id="output-lookup-title">{simulation?"查找预期成果":"查找成果"}</h2>
      <Button className="ef-create-close" variant="ghost" size="32" aria-label="关闭查找" onClick={close}><X size={18}/></Button>
    </header>
    <p>{simulation?"预期成果说明任务要求，不代表学生已提交。":"选择成果版本，查看所在学习点及实际引用。"}</p>
    <input type="search" autoFocus aria-label="搜索成果" placeholder="成果名称、任务或学习点" value={query}
      onKeyDown={event=>{
        if(event.key!=="Escape" || event.nativeEvent.isComposing)return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onChange={event=>setQuery(event.target.value)}/>
    <div>
      {!matches.length && <p role="status">{rows.length?"没有匹配的成果":simulation?"未配置预期成果":"当前范围暂无可定位的成果"}</p>}
      {matches.map(row=><button type="button" key={JSON.stringify([row.place.viewId,row.id,row.key])} onClick={()=>{
        close();
        layer.locate(row.version);
        inspect(row.place.node.id,row.place);
      }}>
        <strong>{row.name}</strong>
        <span>{row.task}{row.version?.roundNumber!=null && " · 第 "+row.version.roundNumber+" 轮"}</span>
        <small>{row.location}</small>
      </button>)}
    </div>
  </ModalDialog>;
}

/** Resolve the other endpoint through the same authorized course locations as the tree. */
export function TaskOutputs({id,relations,map,inspect,issue,focus}:{
  focus?:OutputVersion;
  id:string;relations:Relations;map:ClassCourseMap;issue?:string;
  inspect:(id:string,place?:ChapterLocation)=>void;
}){
  const selected=useRef<HTMLDetailsElement>(null);
  useLayoutEffect(()=>{
    if(!selected.current || !focus || issue)return;
    selected.current.open=true;
    selected.current.scrollIntoView?.({block:"nearest"});
  },[focus,issue]);
  if(issue){
    const expected=relations.expected.get(id);
    return expected?.length?<small>预期成果 · {expected.map(item=>item.name).join("、")}</small>:null;
  }
  const versions=relations.tasks.get(id)?.versions;
  if(!versions?.length)return <small>尚无已保留的成果</small>;
  const places=coursePlacements(map);
  return <div className="cr-outputs">{versions.map(version=>{
    const refs=relations.details.filter(link=>link.source.id===version.id || link.target.id===version.id);
    return <details key={version.id} ref={focus?.id===version.id?selected:undefined}>
      <summary>{versionLabel(version,relations)} · {refs.length?refs.length+" 项引用":"暂无引用"}</summary>
      <small>{version.roundNumber!=null && "第 "+version.roundNumber+" 轮 · "}
        {new Date(version.createdAt).toLocaleString()}</small>
      {refs.map(link=>{
        const incoming=link.target.id===version.id;
        const other=incoming?link.source:link.target;
        const views=incoming?link.sourceViews:link.targetViews;
        const targets=places.filter(place=>views.includes(place.viewId));
        return <div key={JSON.stringify([link.target.id,link.input,link.source.id])}>
          <p>{incoming?"来源":"用于"} · {relations.tasks.get(other.taskId)?.title} · {versionLabel(other,relations)}</p>
          <small>{link.input} · {link.basis==="text"?"文字引用":link.basis==="local_run"?"本机运行记录":"工作流副本"}</small>
          {targets.length!==1 && <p>{targets.length?"请选择学习位置":"暂时无法定位"}</p>}
          {targets.map(place=><button type="button" className="cr-link" key={place.viewId}
            onClick={()=>inspect(place.node.id,place)}>
            {coursePositionLabel(place.chapterTitle, place.lessonTitle, place.node.title)}</button>)}
        </div>;
      })}
    </details>;
  })}</div>;
}
