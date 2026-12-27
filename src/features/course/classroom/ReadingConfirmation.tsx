import { useEffect, useState } from "react";
import { classAccessDenied, classRequest } from "./client";

type ReadingProps = ({accessId:string;courseId?:never;revision?:never}|{accessId?:never;courseId:string;revision:string}) &
  {onConfirmed?:()=>Promise<void>; pointId:string; minimum:number; locked:boolean; done:boolean};
type Observation = {token:string|null; elapsed:number; required:number};

export function ReadingConfirmation({onConfirmed,courseId,revision,accessId,pointId,minimum,locked,done}:ReadingProps) {
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [elapsed,setElapsed]=useState(0);
  const [notice,setNotice]=useState("");
  const timed=!done && !locked && elapsed<minimum;
  useEffect(()=>{
    if(!timed) return;
    let live=true, active=false, pending=false, epoch=0;
    let lastActivity=Date.now();
    let token:string|undefined;
    let timer:number|undefined;
    function schedule(delay:number) {
      window.clearTimeout(timer);
      timer=window.setTimeout(observe,delay);
    }
    function pause() {
      active=false;
      epoch++;
      token=undefined;
      window.clearTimeout(timer);
      setNotice("计时已暂停，请回到本页继续阅读。");
    }
    function visible() {
      return document.visibilityState==="visible" && document.hasFocus() && navigator.onLine;
    }
    async function observe() {
      if(!live || !active) return;
      if(!visible() || Date.now()-lastActivity>60000) return pause();
      if(pending) return schedule(1000);
      const request=epoch;
      pending=true;
      try {
        const result=await classRequest<Observation>("reading-tick",{},{accessId,courseId,revision,pointId,token});
        if(!live || request!==epoch) return;
        token=result.token??undefined;
        setNotice("");
        setElapsed(result.elapsed);
        if(result.elapsed<result.required) schedule(Math.min(10000,1000*(result.required-result.elapsed)));
      } catch (reason) {
        if(!live || request!==epoch) return;
        token=undefined;
        if (accessId && classAccessDenied(reason)) {
          live=false;
          setNotice("暂时无法访问此班级课程，请重新选择。");
          return;
        }
        setNotice("暂时无法核对时长，正在重试。");
        schedule(10000);
      } finally { pending=false; }
    }
    function resume() {
      lastActivity=Date.now();
      if(!visible()) return pause();
      if(!active) {
        active=true;
        schedule(200);
      }
    }
    const events=["focus","online","pointerdown","keydown","scroll","pointermove"];
    for(const name of events) window.addEventListener(name,resume,true);
    window.addEventListener("blur",pause);
    window.addEventListener("offline",pause);
    document.addEventListener("visibilitychange",resume);
    resume();
    return ()=>{
      live=false;
      window.clearTimeout(timer);
      for(const name of events) window.removeEventListener(name,resume,true);
      window.removeEventListener("blur",pause);
      window.removeEventListener("offline",pause);
      document.removeEventListener("visibilitychange",resume);
    };
  },[accessId,courseId,revision,pointId,timed]);
  return <>
    {timed && <p>已核验阅读 {elapsed} / {minimum} 秒。{notice || "切换页面或超过一分钟无操作将暂停计时。"}</p>}
    <button disabled={locked || saving || done || timed} onClick={async()=>{
      setSaving(true);
      setError("");
      try {
        await classRequest("complete-reading",{},{accessId,courseId,revision,pointId});
        await onConfirmed?.();
      } catch(reason) {
        setError((reason as Error).message);
      } finally {setSaving(false);}
    }}>{done?"已确认阅读":saving?"正在保存…":"确认已读完正文"}</button>
    {error && <p role="alert">{error}</p>}
  </>;
}
