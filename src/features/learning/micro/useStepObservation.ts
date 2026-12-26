import { useEffect, useRef } from "react";
import { apiRequest } from "@/shared/api/apiClient";

import { browserFirstRelease } from "@/shared/browser/release";

const idleAfterMs = 60_000;
const retentionMs = 7 * 86_400_000;
const deliveries = new Set<string>();

/** Each entry has its own key so concurrent tabs never overwrite each other's pending events. */
function send(body: string, key: string) {
  if (deliveries.has(key) || !navigator.onLine) return;
  deliveries.add(key);
  void apiRequest("/api/micro", { method:"POST", keepalive:true, body })
    .then(() => localStorage.removeItem(key)).catch(() => undefined)
    .finally(() => deliveries.delete(key));
}
function replay(userId: string) {
  const prefix = "eduflow:step-observation:"+userId+":";
  try {
    for (const key of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      const body = localStorage.getItem(key);
      if (!body) continue;
      const record = JSON.parse(body);
      if (Date.parse(record.clientAt) < Date.now()-retentionMs || record.expectedUserId !== userId) localStorage.removeItem(key);
      else send(body,key);
    }
  } catch { /* Browsers without storage can still deliver current events. */ }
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
    let ordinal = 0;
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
      const eventId = crypto.randomUUID();
      const key = "eduflow:step-observation:"+owner+":"+eventId;
      const body = JSON.stringify({ action:"observe-step", expectedUserId:owner, eventId, visitId, choiceId,
        ordinal:ordinal++, courseId,classAccessId,pathId,revision,stepId,kind,clientAt:new Date().toISOString(),
        visibleMs:Math.round(elapsed),activeMs:Math.round(active) });
      try { localStorage.setItem(key,body); } catch { /* Continue with live delivery. */ }
      send(body,key);
    }
    function visibility() {
      tick(performance.now()); visible=!document.hidden;
      if (visible) lastInteraction=last;
      record(visible ? "resume" : "hidden");
    }
    function interact() { tick(performance.now()); lastInteraction=last; }
    const recover = () => replay(owner);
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
