import {startTransition,useLayoutEffect,useOptimistic,useRef,useState,type ReactNode} from "react";
import {ArrowUpRight, Flag, Search, Waypoints, X} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import {candidates,type OutputContract} from "../learningPoints/outputContract";
import {flushSync} from "react-dom";
import {useLocation,useNavigate,useSearchParams} from "react-router-dom";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import {outputProjection,resolveConnections,type OutputSummary,type OutputVersion} from "../learningPoints/outputConnections";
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
  definitions:readonly {id:string;outputContract?:OutputContract}[]=[], marks?:ReadonlyMap<string,string>,
  {planned=false, chain}:{planned?:boolean;chain?:string}={}){

  const projection=outputProjection(map,summary);
  const counts=new Map<string,number>();
  if(summary)for(const [id,task] of projection.tasks)counts.set(id,task.versions.length);
  // Names may be available to the author or in a platform edition. A
  // declaration is never proof that the learner saved or used a version.
  const expected = new Map(definitions.filter(task=>projection.tasks.has(task.id))
    .map(task=>[task.id,task.outputContract?.outputs ?? []]));
  const cards:OutputDisplay=new Map();
  // Keep the entire history searchable, but route only the current result of
  // each output. An older note may still be the one that result actually used.
  const latest=new Map<string,OutputVersion[]>();
  const root=chain && marks?.has(chain) && projection.tasks.has(chain) ? chain : undefined;
  // A draft or a released plan can only refer to explicitly configured,
  // visible ports in this edition with a unique placement at both ends.
  const plans=planned || summary ? resolveConnections(id=>projection.tasks.get(id)?.viewIds,
    definitions.flatMap(target=>!marks?.has(target.id) ? [] :
      (target.outputContract?.references??[]).flatMap(link=>candidates(link).flatMap(source=>
        marks.has(source.taskId) && expected.get(source.taskId)?.some(port=>port.id===source.outputId)
          ? [{source_task:source.taskId,target_task:target.id,basis:"planned" as const}] : [])))) : [];
  const visible=new Set<string>();
  for(const [id,task] of projection.tasks){
    if(!marks?.has(id))continue;
    const outputs=new Map<string,OutputVersion>();
    for(const v of task.versions){
      const key=JSON.stringify([v.outputId,v.deliveryId]);
      if((outputs.get(key)?.version ?? -1)<v.version)outputs.set(key,v);
    }
    const current=[...outputs.values()];
    latest.set(id,current);
    if(!root || root===id)visible.add(id);
  }
  // Walk exact input snapshots, not the newest version of an upstream
  // task. A newer edit may have used an entirely different set of sources.
  const used=new Map<string,Set<OutputVersion>>();
  const linked=new Set<string>();
  const inputs=new Map<string,typeof projection.details>();
  if(!planned)for(const row of projection.details){
    if(!marks?.has(row.source.taskId) || row.source.outputId.startsWith("@input/") ||
      row.sourceViews.length!==1 || row.targetViews.length!==1)continue;
    const list=inputs.get(row.target.id)??[];
    list.push(row);
    inputs.set(row.target.id,list);
  }
  // Resolve saved inputs first. A planned step without a snapshot starts a
  // new walk, but never substitutes a newer version for an already pinned one.
  const visited=new Set<string>();
  for(const id of visible){
    if(root)for(const link of plans)if(link.targetTask===id)visible.add(link.sourceTask);
    if(root && used.has(id))continue;
    const versions=new Set(latest.get(id));
    for(const result of versions){
      if(visited.has(result.id))continue;
      visited.add(result.id);
      for(const {source,target} of inputs.get(result.id)??[]){
        versions.add(source);
        visible.add(source.taskId);
        linked.add(JSON.stringify([source.taskId,target.taskId]));
        for(const v of [source,target]){
          const refs=used.get(v.taskId)??new Set();
          refs.add(v);
          used.set(v.taskId,refs);
        }
      }
    }
  }
  for(const [id,task] of projection.tasks){
    if(!visible.has(id) || !marks?.has(id))continue;
    const versions=[...(used.get(id) ?? latest.get(id) ?? [])];
    const single=versions.length===1?versions[0]:undefined;
    const name=single && declaredName(single,expected);
    cards.set(id,{title:name || marks.get(id) || expected.get(id)?.[0]?.name || task.title,task:task.title,
      version:single?"第 "+single.version+" 版":versions.length?versions.length+" 个版本":summary?"未保存":"",
      saved:!!versions.length,focus:single});
  }
  const isUsed=(link:{sourceTask:string;targetTask:string})=>linked.has(JSON.stringify([link.sourceTask,link.targetTask]));
  const links=[...projection.links.filter(isUsed),...plans.filter(link=>visible.has(link.targetTask) && !isUsed(link))];
  return {...projection,counts,expected,cards,links,chain:root};
}

/** Share the pending layer with cards, edges, details and the switch. Once
 * navigation commits, the URL owns it again (including Back and reload). */
export function useRelationLayer(current:URLSearchParams) {
  const location=useLocation();
  const navigate=useNavigate();
  const [focus,locate]=useState<OutputVersion>();
  const [params,show]=useOptimistic(current);
  const output=params.get("connections")==="output";
  // A second action (e.g. Esc while clearing a chain) must start from the
  // pending search, even before the nested router commits its transition.
  function update(next:URLSearchParams){
    flushSync(()=>startTransition(()=>{
      show(next);
      void navigate({search:next.toString(),hash:location.hash},{state:location.state,preventScrollReset:true});
    }));
  }
  function trace(id?:string){
    const next=new URLSearchParams(params);
    if(id)next.set("chain",id);else next.delete("chain");
    update(next);
  }
  function change(value:boolean) {
    if(value===output)return;
    locate(undefined);
    const next=new URLSearchParams(params);
    next.delete("chain");
    next.delete("layer");
    if(next.has("node") && !next.has("student")){
      next.delete("tasks");
      next.delete("task");
    }
    if(value)next.set("connections","output");else next.delete("connections");
    update(next);
  }
  return {params,output,change,focus,locate,trace,chain:output ? params.get("chain")??undefined : undefined};
}

export function TaskChain({relations,id,trace}:{relations:Relations;id?:string;trace:(id?:string)=>void}){
  const names=(incoming:boolean)=>[...new Set(relations.links.flatMap(link=>{
    if((incoming?link.targetTask:link.sourceTask)!==id)return [];
    return relations.cards.get(incoming?link.sourceTask:link.targetTask)?.title??[];
  }))].join("、");
  const before=id && names(true),after=id && names(false);
  if(id && !before && !after)return null;
  return <>
    {before && <small className="cw-chain-neighbor">来自 · {before}</small>}
    {after && <small className="cw-chain-neighbor">用于 · {after}</small>}
    {(!id || before && !relations.chain) && <Button variant="ghost" className="cw-trace" icon={<Waypoints size={15} aria-hidden/>} size="32"
    onClick={()=>trace(id)}>{id?"只看这条任务链":"全部里程碑"}</Button>}
  </>;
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

function declaredName(version:OutputVersion,expected:Map<string,OutputContract["outputs"]>){
  const name=expected.get(version.taskId)?.find(item=>item.id===version.outputId)?.name;
  // Do not expose opaque port identifiers to the learner.
  return name || (/[\u4e00-\u9fff]/.test(version.outputId)?version.outputId:undefined);
}

function outputTitle(version:OutputVersion,relations:Relations) {
  if(version.outputId.startsWith("@input/"))return "自行提供的内容";
  return declaredName(version,relations.expected) || relations.tasks.get(version.taskId)?.title || "已存内容";
}

export type OutputDisplay = Map<string,{
  title:string;task:string;version:string;saved:boolean;focus?:OutputVersion;
}>;

export function RelationSwitch(props:RelationProps){
  const {layer,relations,issue,retry,simulation}=props;
  const {key}=useLocation();
  const open=layer.output;
  const empty=!issue && !relations.cards.size;
  const status=issue || (empty?"本课程还没有里程碑":relations.unresolved.length?"部分版本有多个学习位置，请在记录中选择。":"");
  return <div className="cw-relation-switch">
    <SegmentedControl sliding label="课程关系" value={open?"output":"learning"}
      options={[{value:"learning",label:"学习顺序",icon:<Waypoints size={16} aria-hidden/>},
        {value:"output",label:"里程碑",icon:<Flag size={16} aria-hidden/>}]}
      onChange={value=>layer.change(value==="output")}/>
    {open && (status || retry || simulation || relations.chain || relations.versions.length>0) && <div className="cw-output-caption">
      {relations.chain && <TaskChain relations={relations} trace={layer.trace}/>}
      {status && <span role="status">{status}</span>}
      {empty && <Button size="32" variant="ghost" onClick={()=>layer.change(false)}>查看学习顺序</Button>}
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
    <Button size="32" className="cw-find-saved" icon={<Search size={15} aria-hidden/>}
      onClick={()=>search(true)}>{props.simulation?"查找预期成果":"查找已存版本"}</Button>
    {searching && <OutputLookup {...props} close={()=>search(false)}/>}
  </>;
}

function versionLabel(version:OutputVersion,relations:Relations) {
  return outputTitle(version,relations)+" · 第 "+version.version+" 版";
}

function OutputLookup({map,relations,simulation,layer,inspect,close}:RelationProps & {close:()=>void}) {
  const [query,setQuery]=useState("");
  const places=new Map(coursePlacements(map).map(place=>[place.viewId,place]));
  const rows=[...relations.tasks].flatMap(([id,task])=>{
    if(simulation && !relations.cards.has(id))return [];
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
      <h2 id="output-lookup-title">{simulation?"查找预期成果":"查找已存版本"}</h2>
      <Button className="ef-create-close" variant="ghost" size="32" aria-label="关闭查找" onClick={close}><X size={18} aria-hidden/></Button>
    </header>
    <p>{simulation?"预期成果说明任务要求，不代表学生已提交。":"选一个版本，在课程树里查看它来自哪项任务，又用在了哪里。"}</p>
    <input type="search" name="output-search" autoComplete="off" autoFocus aria-label="搜索版本" placeholder="搜索名称、任务或学习点…" value={query}
      onKeyDown={event=>{
        if(event.key!=="Escape" || event.nativeEvent.isComposing)return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onChange={event=>setQuery(event.target.value)}/>
    <div>
      {!matches.length && <p role="status">{rows.length?"没有匹配的记录":simulation?"未配置预期成果":"当前范围暂无可定位的版本"}</p>}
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
export function TaskOutputs({id,relations,map,inspect,issue,focus,locate,renderText}:{
  focus?:OutputVersion;
  renderText?:(version:OutputVersion)=>ReactNode;
  locate?:(version:OutputVersion)=>void;
  id:string;relations:Relations;map:ClassCourseMap;issue?:string;
  inspect:(id:string,place?:ChapterLocation)=>void;
}){
  const selected=useRef<HTMLDetailsElement>(null);
  const current=focus?.taskId===id ? focus : relations.cards.get(id)?.focus;
  const [expanded,expand]=useState<string>();
  useLayoutEffect(()=>{
    if(!selected.current || !current || issue)return;
    selected.current.open=true;
    if(focus===current){
      selected.current.querySelector("summary")?.focus({preventScroll:true});
      selected.current.scrollIntoView?.({block:"nearest"});
    }
  },[focus,issue,current]);
  if(issue){
    const expected=relations.expected.get(id);
    return expected?.length?<small>预期成果 · {expected.map(item=>item.name).join("、")}</small>:null;
  }
  const versions=relations.tasks.get(id)?.versions;
  if(!versions?.length)return <small>还没有保存内容</small>;
  const places=coursePlacements(map);
  return <div className="cr-outputs">{versions.map(version=>{
    const refs=relations.details.filter(link=>link.source.id===version.id || link.target.id===version.id);
    return <details key={version.id} ref={current?.id===version.id?selected:undefined}
      onToggle={event=>{
        const open=event.currentTarget.open;
        expand(previous=>open?version.id:previous===version.id?undefined:previous);
      }}>
      <summary>{versionLabel(version,relations)} · {refs.length?refs.length+" 处使用记录":"尚未用在其他任务中"}</summary>
      <small>{version.roundNumber!=null && "第 "+version.roundNumber+" 轮 · "}
        {new Date(version.createdAt).toLocaleString("zh-CN")}</small>
      {expanded===version.id && renderText?.(version)}
      {refs.map(link=>{
        const incoming=link.target.id===version.id;
        const other=incoming?link.source:link.target;
        const views=incoming?link.sourceViews:link.targetViews;
        const targets=places.filter(place=>views.includes(place.viewId));
        return <div key={JSON.stringify([link.target.id,link.input,link.source.id])}>
          <strong>{incoming?"用到的内容":"用于"}</strong>
          {targets.length!==1 && <p>{targets.length?"请选择学习位置":versionLabel(other,relations)+" · 暂时无法定位"}</p>}
          {targets.map(place=><button type="button" className="cr-link" key={place.viewId}
            onClick={()=>{locate?.(other);inspect(place.node.id,place);}}>
            <span>{versionLabel(other,relations)}
              <small>{targets.length>1?coursePositionLabel(place.chapterTitle,place.lessonTitle,place.node.title)
                : relations.tasks.get(other.taskId)?.title} · {link.basis==="text"?"文字引用":link.basis==="local_run"?"本机运行记录":"工作流副本"}</small>
            </span><ArrowUpRight size={15} aria-hidden/>
          </button>)}
        </div>;
      })}
    </details>;
  })}</div>;
}
