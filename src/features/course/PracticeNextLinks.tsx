import {ArrowRight} from "lucide-react";
import {Link,useLocation,useNavigate} from "react-router-dom";
import {courseEntryState,opensHere} from "./pages/courseEntry";
import {classNextLinks,type ClassNextPractice} from "./classroom/classNextPractice";
import "./practiceNextLinks.css";

export type PracticeNextAction={title:string;action:string;links:{label:string;path:string;returnTo?:string}[]};

/** The overview acts on the same issued task as the course directory.
 * Normal clicks on the route remain lesson inspections. */
export function PracticeRouteNext({next,destination}:{next:PracticeNextAction;destination:(link:PracticeNextAction["links"][number])=>{to:string;state:unknown}}){
  const choose=next.links.length>1;
  return <>
    <strong>{next.title}</strong>
    {choose && <small>选择学习位置</small>}
    {next.links.map(link=><Link key={link.path} className="ct-next" {...destination(link)}
      aria-label={[next.action,next.title,link.label].filter(Boolean).join(" · ")}>{next.action}{choose && " · "+link.label}</Link>)}
  </>;
}

type NextLinkProps={source:"my"|"archive";scope:string;rowAddress?:()=>string};

export function PracticeNextLinks({next,source,scope,rowAddress}:NextLinkProps & {next:PracticeNextAction}){
  const compact = source === "my" && next.links.length === 1;
  const location=useLocation();
  const navigate=useNavigate();
  if(!next.links.length)return null;
  function entry(returnTo?:string, origin=location.pathname+location.search+location.hash){
    const state=courseEntryState(source,origin);
    return returnTo?{...state,returnTo}:state;
  }
  return <nav className={compact ? "ef-practice-next is-inline" : "ef-practice-next"} aria-label={scope+" · 下一步"}>
    {next.links.length>1 && <small>选择「{next.title}」的学习位置</small>}
    {next.links.map(link=><Link key={link.path} to={link.path} state={entry(link.returnTo)}
      onClick={event=>{
        if(!rowAddress || !opensHere(event))return;
        event.preventDefault();
        // Remember the actual scroll position for browser Back and for the course's own return.
        const origin=rowAddress();
        navigate(origin,{replace:true,state:location.state});
        navigate(link.path,{state:entry(link.returnTo,origin)});
      }}
      aria-label={[scope,next.action,next.title,link.label].filter(Boolean).join(" · ")}>
      <span>{compact ? "继续" : next.action} · {next.title}{!compact && link.label && <small>{link.label}</small>}</span>
      <ArrowRight size={15} aria-hidden/>
    </Link>)}
  </nav>;
}

export function ClassPracticeNextLinks({next,...props}:NextLinkProps & {next:ClassNextPractice}){
  const links=classNextLinks(next);
  return <PracticeNextLinks {...props} next={{action:next.action,title:next.title,
    links:links.map(link=>({...link,label:"第 "+next.roundNumber+" 轮 · "+link.label}))}}/>;
}
