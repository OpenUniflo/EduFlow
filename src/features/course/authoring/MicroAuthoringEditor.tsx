import {lazy, Suspense, useState} from "react";
import {useLocation,useNavigate,useSearchParams} from "react-router-dom";
import {BookOpen,Eye,Plus,SquarePen} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {PracticeActions} from "../classroom/PracticeActions";
import type {MicroLearningPath} from "@/features/learning/micro/microLearning";
import {replaceCourseMicro} from "./microEdits";
import {newId,newPath} from "./exerciseDraft";
import "./exercise.css";

const Editor=lazy(()=>import("./ExercisePage"));
export type MicroEditorProps={issuedOnly?:boolean;versioned?:boolean;paths:MicroLearningPath[];courseId:string;knowledgeId:string;
  pointTitle?:string;disabled?:boolean;error?:string;onPathsChange:(paths:MicroLearningPath[])=>boolean|void|Promise<boolean|undefined>};

export function MicroAuthoringEditor(props:MicroEditorProps){
  const {paths,courseId,knowledgeId,disabled,versioned,onPathsChange}=props;
  const [query,route]=useSearchParams();
  const location=useLocation();
  const navigate=useNavigate();
  const [error,fail]=useState("");
  const scoped=paths.filter(p=>p.knowledgeId===knowledgeId);
  const id=query.get("exercise");
  const current=scoped.find(p=>p.id===id);
  function open(target:string,trial=false){
    const next=new URLSearchParams(query);
    next.set("exercise",target);
    if(trial)next.set("try","1");
    route(next,{state:{...location.state,exerciseReturn:true},preventScrollReset:true});
  }
  function back(){
    if(location.state?.exerciseReturn){navigate(-1);return;}
    const next=new URLSearchParams(query);
    next.delete("exercise");next.delete("try");route(next,{replace:true,preventScrollReset:true});
  }
  async function update(path:MicroLearningPath,action:"remove"|"version"|"up"|"down"){
    if(disabled)return;
    fail("");
    try{
      let result=paths.slice();
      if(action==="remove"||action==="version"){
        if(!window.confirm((action==="version"?"创建新版并归档原版":"从草稿移除")+"「"+path.title+"」？已发放版本和历史记录保留。"))return;
        result=paths.flatMap(p=>p!==path?[p]:action==="version"?[replaceCourseMicro(p,newId)]:[]);
      }else{
        const target=scoped[scoped.indexOf(path)+(action==="up"?-1:1)];
        if(!target)return;
        result[paths.indexOf(target)]=path;result[paths.indexOf(path)]=target;
      }
      if(await onPathsChange(result)===false)fail("未能更新，请重试。");
    }catch{fail("未能更新，请核对原有步骤与跳转。");}
  }
  return <section className="me-summary">
    <div className="me-between"><h3>本课小练习</h3><Button variant="ghost" size="32" icon={<Plus size={16}/>} disabled={disabled} onClick={()=>open("new")}>新建练习</Button></div>
    {error&&<small role="alert">{error}</small>}
    {!scoped.length&&<small>还没有练习</small>}
    {scoped.map((p,n)=><article key={p.id}>
      <div className="me-between"><strong>{p.title}</strong>
        <PracticeActions label={"管理「"+p.title+"」"} disabled={disabled}>
          {!!n&&<button onClick={()=>void update(p,"up")}>上移</button>}
          {n<scoped.length-1&&<button onClick={()=>void update(p,"down")}>下移</button>}
          {versioned&&p.revision&&<button onClick={()=>void update(p,"version")}>创建新版</button>}
          <button className="cw-destructive" onClick={()=>void update(p,"remove")}>移除练习</button>
        </PracticeActions>
      </div>
      <small>{p.required?"必修":"选修"} · {p.units.length} 组 · {p.units.reduce((n,u)=>n+u.steps.length,0)} 题 · 预计 {p.estimatedMinutes} 分钟</small>
      <div className="me-actions"><Button icon={<Eye size={15}/>} disabled={disabled} size="32" onClick={()=>open(p.id,true)}>试做</Button>
      <Button icon={p.revision?<BookOpen size={15}/>:<SquarePen size={15}/>} variant="primary" disabled={disabled} size="32" onClick={()=>open(p.id)}>编辑练习</Button></div>
    </article>)}
    {(current||id==="new")&&<Suspense fallback={<p role="status">正在打开编辑页…</p>}><Editor key={knowledgeId+(location.state?.newExerciseId===id?"new":id)} {...props}
      initial={()=>current??newPath(courseId,knowledgeId,!scoped.some(p=>p.required&&p.mode==="learn"))}
      trialOnly={query.has("try")} exit={back}/></Suspense>}
  </section>;
}
