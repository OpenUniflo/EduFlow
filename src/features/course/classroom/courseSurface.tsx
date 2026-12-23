import {useLocation,useSearchParams} from "react-router-dom";
import type {OutputConnection} from "../learningPoints/outputConnections";
import type {ClassCourseMap} from "./courseMap";
import {courseViewState} from "./editorView";

/** A URL fixes the placement, never grants access. Only examine the authorized map. */
export function courseLocation(map:ClassCourseMap,params:URLSearchParams,chapter?:string) {
  const focus=params.get("point")??params.get("focus")??params.get("node");
  const key=focus?.replace(/^(knowledge|chapter|point):/,"");
  const task=focus?.startsWith("assignment:")?focus.slice(11):params.get("station")?.replace(/^assignment:/,"");
  const requested=params.get("chapter")??chapter;
  const scope=requested ? map.chapters.filter(c=>c.id===requested) : map.chapters;
  const matches=scope.flatMap(c=>c.nodes.filter(n=>task ? n.tasks.some(t=>t.id===task) : n.id===key)
    .map(node=>({node,chapter:c})));
  if(!matches.length && key && !task && !focus?.startsWith("chapter:")){
    for(const c of scope)for(const node of c.nodes)if(node.title===key)matches.push({node,chapter:c});
  }
  if(!matches.length && !task){
    const c=scope.find(c=>c.id===(key??chapter));
    if(c?.nodes[0])matches.push({chapter:c,node:c.nodes[0]});
  }
  return {point:matches.length===1?matches[0].node:undefined,chapterId:matches.length===1?matches[0].chapter.id:undefined,
    choices:matches.length>1?matches:[],missing:!!(focus||task||chapter)&&!matches.length};
}

export function courseSelection(...args:Parameters<typeof courseLocation>){return courseLocation(...args).point;}

export function PlacementChoice({selection}:{selection:ReturnType<typeof courseLocation>}){
  const [params,setParams]=useSearchParams();
  const location=useLocation();
  if(selection.missing)return <p role="alert">当前位置不可用，请在课程中重新选择。</p>;
  return <section><h3>请选择章节</h3>{selection.choices.map(({chapter,node})=>
    <button key={JSON.stringify([chapter.id,node.id])} onClick={()=>{
      const next=new URLSearchParams(params);
      next.set("point",node.id);next.set("chapter",chapter.id);next.delete("station");
      setParams(next,{state:location.state});
    }}>{chapter.title} · {node.title}</button>)}</section>;
}

export function selectPlacement(params:URLSearchParams,map:ClassCourseMap,id?:string){
  if(id)params.set("point",id);else params.delete("point");
  const sameChapter=map.chapters.find(c=>c.id===params.get("chapter"))?.nodes.some(n=>n.id===id);
  if(!sameChapter)params.delete("chapter");
  const matches=map.chapters.filter(c=>c.nodes.some(n=>n.id===id));
  if(matches.length===1)params.set("chapter",matches[0].id);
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
