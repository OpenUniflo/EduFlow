import {useLocation,useSearchParams} from "react-router-dom";
import type {OutputConnection} from "../learningPoints/outputConnections";
import type {ClassCourseMap} from "./courseMap";
import {courseViewState} from "./editorView";

export function courseSelection(map:ClassCourseMap,params:URLSearchParams,chapter?:string){
  const nodes=map.chapters.flatMap(c=>c.nodes);
  const focus=params.get("point")??params.get("focus")??params.get("node");
  const key=focus?.replace(/^(knowledge|chapter|point):/,"");
  const task=focus?.startsWith("assignment:")?focus.slice(11):params.get("station")?.replace(/^assignment:/,"");
  return nodes.find(n=>n.id===key)??nodes.find(n=>n.tasks.some(t=>t.id===task))
    ??map.chapters.find(c=>c.id===(key??chapter))?.nodes[0];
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
