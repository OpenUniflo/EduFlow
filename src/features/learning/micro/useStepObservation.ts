import { retryScope } from "@/shared/api/releaseClient";
import { useEffect, useRef } from "react";
import { apiRequest } from "@/shared/api/apiClient";

import { browserFirstRelease } from "@/shared/browser/release";
import { definitiveMicroRejection } from "./microDelivery";

const idleAfterMs = 60_000;
const retentionMs = 7 * 86_400_000;
const deliveries = new Set<string>();

/** Retain each observation only until the server returns a definite outcome.
 * A rejected historical visit must not stop a new, authorized one. */
export function observationDelivery(owner:string,visitId:string) {
  const scope=retryScope();
  const prefix=(scope?"eduflow:scoped-observation:"+scope+":":"eduflow:step-observation:")+owner+":";
  let closed=false;
  function send(body:string,key:string,current:boolean) {
    if(deliveries.has(key) || !navigator.onLine)return;
    deliveries.add(key);
    return apiRequest<{recorded:boolean}>("/api/micro",{method:"POST",keepalive:true,body})
      .then(result=>{if(result?.recorded===true)localStorage.removeItem(key);})
      .catch(error=>{
        if(!definitiveMicroRejection(error))return;
        if(current && [403,404,409].includes(error.status))closed=true;
        try {localStorage.removeItem(key);} catch { /* Storage is unavailable. */ }
      })
      .finally(()=>deliveries.delete(key));
  }
  function replay() {
    const pending=[];
    try {
      for(const key of Object.keys(localStorage).filter(k=>k.startsWith(prefix))) {
        const body=localStorage.getItem(key);
        if(!body)continue;
        let event;
        try {event=JSON.parse(body);} catch {localStorage.removeItem(key);continue;}
        if(event?.action!=="observe-step" || event.expectedUserId!==owner || prefix+event.eventId!==key ||
          !Number.isFinite(Date.parse(event.clientAt)) || Date.parse(event.clientAt)<Date.now()-retentionMs)
          localStorage.removeItem(key);
        else pending.push(send(body,key,event.visitId===visitId));
      }
    } catch { /* Browsers without storage can still deliver current events. */ }
    return Promise.all(pending);
  }
  function record(event:{eventId:string;clientAt:string;kind:string;[name:string]:unknown}) {
    if(closed)return;
    const key=prefix+event.eventId;
    const body=JSON.stringify({...event,action:"observe-step",expectedUserId:owner,visitId});
    try {localStorage.setItem(key,body);} catch { /* Continue with live delivery. */ }
    return send(body,key,true);
  }
  return {record,replay};
}
export function useStepObservation(userId: string | undefined, courseId: string | undefined, pathId: string,
  revision: number, stepId: string, explanation: boolean,choiceId?:string,classAccessId?:string) {
  const observation = useRef<{visitId:string;hintSeen:boolean} | undefined>(undefined);
  const report = useRef<((kind: string) => void) | undefined>(undefined);
  useEffect(() => {
    if (browserFirstRelease || !userId) return;
    const owner = userId;
    const visitId = crypto.randomUUID();
    observation.current={visitId,hintSeen:false};
    const delivery=observationDelivery(owner,visitId);
    let ordinal=0;
    let last = performance.now();
    let visible = !document.hidden;
    let lastInteraction = last;
    let elapsed = 0;
    let active = 0;
    function tick(now: number) {
      if (visible) {
        elapsed += now-last;
        active += Math.max(0,Math.min(now,lastInteraction+idleAfterMs)-last);
      }
      last=now;
    }
    function record(kind: string) {
      tick(performance.now());
      delivery.record({eventId:crypto.randomUUID(),choiceId,ordinal:ordinal++,courseId,classAccessId,pathId,
        revision,stepId,kind,clientAt:new Date().toISOString(),
        visibleMs:Math.round(elapsed),activeMs:Math.round(active)});
    }
    function visibility() {
      tick(performance.now()); visible=!document.hidden;
      if (visible) lastInteraction=last;
      record(visible ? "resume" : "hidden");
    }
    function interact() { tick(performance.now()); lastInteraction=last; }
    const recover=delivery.replay;
    recover();
    const retry = window.setInterval(recover,30_000);
    report.current=record; record("enter");
    document.addEventListener("visibilitychange",visibility);
    for (const type of ["pointerdown","keydown","scroll"]) document.addEventListener(type,interact,{capture:true,passive:true});
    window.addEventListener("online",recover);
    return () => {
      clearInterval(retry);
      document.removeEventListener("visibilitychange",visibility);
      for (const type of ["pointerdown","keydown","scroll"]) document.removeEventListener(type,interact,true);
      window.removeEventListener("online",recover);
      record("leave"); report.current=undefined; observation.current=undefined;
    };
  }, [userId,courseId,pathId,revision,stepId,choiceId,classAccessId]);
  useEffect(() => { if (explanation && observation.current) { observation.current.hintSeen=true; report.current?.("explanation"); } }, [explanation,userId,courseId,pathId,revision,stepId,choiceId,classAccessId]);
  return observation;
}
