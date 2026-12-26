import {ArrowRight} from "lucide-react";
import {Link,useLocation} from "react-router-dom";
import {courseEntryState} from "./pages/courseEntry";
import {classNextLinks,type ClassNextPractice} from "./classroom/classNextPractice";
import "./practiceNextLinks.css";

export type PracticeNextAction={title:string;action:string;links:{label:string;path:string;returnTo?:string}[]};

/** The overview acts on the same issued task as the course directory.
 * Normal clicks on the route remain lesson inspections. */
export function PracticeRouteNext({next,open}:{next:PracticeNextAction;open:(link:PracticeNextAction["links"][number])=>void}){
  const choose=next.links.length>1;
  return <>
    <strong>{next.title}</strong>
    {choose && <small>选择学习位置</small>}
    {next.links.map(link=><button key={link.path} className="ct-next"
      aria-label={[next.action,next.title,link.label].filter(Boolean).join(" · ")}
      onClick={()=>open(link)}>{next.action}{choose && " · "+link.label}</button>)}
  </>;
}

export function PracticeNextLinks({next,source,scope}:{next:PracticeNextAction;source:"my"|"archive";scope:string}){
  const {pathname,search}=useLocation();
  if(!next.links.length)return null;
  const state=courseEntryState(source,source==="my"?"/?panel=1":pathname+search);
  return <nav className="ef-practice-next" aria-label={scope+" · 下一步"}>
    {next.links.length>1 && <small>选择「{next.title}」的学习位置</small>}
    {next.links.map(link=><Link key={link.path} to={link.path} state={link.returnTo?{...state,returnTo:link.returnTo}:state}
      aria-label={[scope,next.action,next.title,link.label].filter(Boolean).join(" · ")}>
      <span>{next.action} · {next.title}{link.label && <small>{link.label}</small>}</span>
      <ArrowRight size={15} aria-hidden/>
    </Link>)}
  </nav>;
}

export function ClassPracticeNextLinks({next,source,scope}:{next:ClassNextPractice;source:"my"|"archive";scope:string}){
  const links=classNextLinks(next);
  return <PracticeNextLinks source={source} scope={scope} next={{action:next.action,title:next.title,
    links:links.map(link=>({...link,label:"第 "+next.roundNumber+" 轮 · "+link.label}))}}/>;
}
