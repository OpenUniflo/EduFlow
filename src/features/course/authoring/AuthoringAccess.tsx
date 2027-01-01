import {ModalDialog} from "@/shared/ui/ModalDialog";
import {Button} from "@/shared/ui/Button";
import {createContext,useContext,useLayoutEffect,useState,type ReactNode} from "react";
import {apiRequest,ApiRequestError} from "@/shared/api/apiClient";
import {observeClasswork} from "../classroom/client";
import type {CourseAuthoringAccess,CourseAuthoringDraftRead,CourseAuthoringDraftRepository} from "./CourseAuthoringDraftRepository";
import "../classroom/classroom.css";

type State="ready"|"checking"|"offline"|"archived"|"role"|"course"|"changed";
type Probe=CourseAuthoringAccess & {draftRevision:number};
type Operation="read"|"write"|"publish";
const closed=(state:State)=>state==="role" || state==="course";
const unavailable="当前无法确认课程编辑权限，请重新核对。";

// One instance belongs to one signed-in account and one route. A refresh
// checks permission and revisions only. Never overwrite a mounted draft.
function createScope(actor:string,courseId:string,display:(state:State)=>void){
  let state:State="ready",generation=0,disposed=false;
  let latest:AbortController|undefined;
  let pending:Promise<void>|undefined;
  let base:Probe|undefined;
  let expiry:number|undefined;
  let advance=0;
  function show(next:State){
    if(disposed || closed(state))return;
    state=next;
    if(closed(next)){
      window.clearTimeout(expiry);
      latest?.abort();
      try{localStorage.removeItem("class-editor:"+actor+":"+courseId);}catch{/* Storage may be disabled. */}
    }
    // The write gate above changes synchronously. Only a failed check
    // pauses the visible editor; retrying keeps that pause until verified.
    if (next !== "checking") display(next);
  }
  function verify(result:Probe,started:number){
    if(result.actor!==actor || result.courseId!==courseId){show("role");return;}
    if(base && base.maintenance?.id!==result.maintenance?.id){show("course");return;}
    if(result.maintenance){
      // Subtract the entire request time. A delayed answer must not extend a
      // server-side grant. One timer per access, even if the browser is offline.
      const remaining=result.maintenance.remaining-(performance.now()-started);
      window.clearTimeout(expiry);
      if(!(remaining>0)){show("course");return;}
      expiry=remaining>2147483647?window.setTimeout(check,2147483647):window.setTimeout(()=>show("course"),remaining);
    }else if(!result.canEdit){show("archived");return;}
    if(base && (result.courseRevision!==base.courseRevision || result.draftRevision!==base.draftRevision)){
      show("changed");return;
    }
    base=result;
    show("ready");
  }
  function check(){
    if(disposed || closed(state))return Promise.resolve();
    latest?.abort();
    const controller=new AbortController(),version=advance,started=performance.now();
    latest=controller;
    show("checking");
    const timer=window.setTimeout(()=>controller.abort(),12000);
    const aborted=new Promise<never>((_,reject)=>{
      controller.signal.addEventListener("abort",()=>reject(Error(unavailable)),{once:true});
    });
    pending=Promise.race([aborted,apiRequest<Probe>("/api/course-authoring?view=access&courseId="+encodeURIComponent(courseId),
      {signal:controller.signal,cache:"no-store"})]).then(result=>{
      if(controller!==latest)return;
      if(version!==advance){check();return;}
      verify(result,started);
    }).catch(error=>{
      if(controller!==latest)return;
      if(error instanceof ApiRequestError && error.status===403)show("role");
      else if(error instanceof ApiRequestError && error.status===404)show("course");
      else show("offline");
    }).finally(()=>{
      window.clearTimeout(timer);
      if(controller===latest){latest=undefined;pending=undefined;}
    });
    return pending;
  }
  async function run<T>(request:()=>Promise<T>,kind:Operation="read"):Promise<T>{
    const issued=generation;
    if(kind==="publish"){
      // A successful send can invalidate permissions twice (local event and
      // BroadcastChannel). Join the latest check without starting a competing
      // one. Bound the entire wait even if more events keep arriving.
      const version=advance,original=base;
      if(!base && state==="ready")check();
      if(pending){
        let timer:number|undefined;
        const deadline=new Promise<never>((_,reject)=>{
          timer=window.setTimeout(()=>reject(Error(unavailable)),12000);
        });
        try{
          while(!disposed && issued===generation && pending)await Promise.race([pending,deadline]);
        }finally{window.clearTimeout(timer);}
      }
      if(!base || base.actor!==actor || base.courseId!==courseId || version!==advance ||
        (original && (base.courseRevision!==original.courseRevision || base.draftRevision!==original.draftRevision)))
        throw Error(unavailable);
    }
    if(disposed || issued!==generation || closed(state) || (kind!=="read" && state!=="ready"))
      throw Error(state==="changed"?"草稿已变化，请核对其他窗口的修改。":unavailable);
    if(kind!=="read" && base && !base.canEdit)throw Error("当前只允许查看课程文字。");
    if(kind==="publish" && base && !base.canPublish)throw Error("课程已归档，请先恢复课程。");
    try{
      const value=await request();
      if(disposed || issued!==generation || closed(state))throw Error(unavailable);
      return value;
    }catch(error){
      if(!disposed && issued===generation && error instanceof ApiRequestError){
        if(error.code==="authoring_forbidden")show("role");
        else if(error.code==="course_not_found" || error.code==="course_edit_required")show("course");
        else if(error.status===403 || error.status===404 || error.code==="course_archived")check();
      }
      throw error;
    }
  }
  async function save<T extends {revision:number}>(write:()=>Promise<T>){
    const saved=await run(write,"write");
    if(base)base={...base,draftRevision:saved.revision};
    advance++;
    if(state==="changed")void check();
    return saved;
  }
  function draftStore(source:CourseAuthoringDraftRepository):CourseAuthoringDraftRepository{
    return {
      async getDraft(id){
        const started=performance.now();
        const result:CourseAuthoringDraftRead=await run(()=>source.getDraft(id));
        if(result.authority){
          base={...result.authority,draftRevision:result.draft?.revision??result.authority.draftRevision??0};
          if(state==="ready")verify(base,started);
          else if(base.maintenance)void check();
        }
        return result;
      },
      saveDraft:(id,payload)=>save(()=>source.saveDraft(id,payload)),
      saveDraftText:(id,payload)=>save(()=>source.saveDraftText(id,payload)),
      publish:(...args)=>run(()=>source.publish(...args),"publish"),
    };
  }
  function watch(){
    disposed=false;
    const unsubscribe=observeClasswork(check);
    return ()=>{
      disposed=true;
      generation++;
      window.clearTimeout(expiry);
      latest?.abort();
      latest=undefined;
      pending=undefined;
      unsubscribe();
    };
  }
  return {run,check,watch,draftStore,save};
}

const context=createContext<Pick<ReturnType<typeof createScope>,"run"|"check"|"draftStore"|"save">>({
  run:request=>request(),save:request=>request(),check:()=>Promise.resolve(),draftStore:source=>source,
});
export const useAuthoringAccess=()=>useContext(context);

export function AuthoringAccess({actor,courseId,children,preview=false}:{
  actor:string;courseId:string;children:ReactNode;preview?:boolean;
}){
  return <ScopedEditor key={JSON.stringify([actor,courseId])} actor={actor} courseId={courseId} preview={preview}>{children}</ScopedEditor>;
}
function ScopedEditor({actor,courseId,children,preview}:{
  actor:string;courseId:string;children:ReactNode;preview:boolean;
}){
  const [state,display]=useState<State>("ready");
  const [scope]=useState(()=>createScope(actor,courseId,display));
  const lost=closed(state);
  useLayoutEffect(()=>lost?undefined:scope.watch(),[scope,lost]);
  if(lost)return <AuthoringClosed roleLost={state==="role"} recheck/>;
  const blocked=state==="offline" || (state==="archived" && !preview);
  return <context.Provider value={scope}>
    {state==="changed" && <p className="cw-author-warning" role="alert">课程或草稿已在其他窗口更新。本页保留了你的修改，请核对后重新打开。</p>}
    {children}
    {blocked && <AccessPause state={state} retry={scope.check}/>}
  </context.Provider>;
}

export function AuthoringClosed({roleLost,recheck=false}:{roleLost:boolean;recheck?:boolean}){
  return <main className="cw-page cw-course-loading">
    <section>
      <p role="alert">{roleLost?"你已没有课程管理权限，请返回首页。":"当前已无权编辑此课程，请返回教学管理。"}</p>
      <div className="cw-row">
        <a className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--40" href={roleLost?"/":"/teaching"}>{roleLost?"返回首页":"返回教学管理"}</a>
        {recheck && <Button variant="primary" onClick={()=>window.location.reload()}>重新核对权限</Button>}
      </div>
    </section>
  </main>;
}

// A native modal covers other open dialogs as well as the editor. Keep the
// React tree and unsaved input intact during transient failures.
function AccessPause({state,retry}:{state:State;retry:()=>void}){
  return <ModalDialog className="cw-dialog cw-card cw-author-check" onDismiss={()=>{}} aria-label="核对课程编辑权限">
      <p role="alert">{state==="archived"?"课程已归档，请从教学管理恢复为草稿后再编辑。":"暂时无法核对课程编辑权限。本页保留了你的修改，请恢复连接后重试。"}</p>
      <footer><a className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--40" href="/teaching">返回教学管理</a><button className="cw-primary" onClick={retry}>重新核对</button></footer>
  </ModalDialog>;
}
