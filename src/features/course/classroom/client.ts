import { readMapPages } from "../learningPoints/mapPages";
import { useCallback, useEffect, useState } from "react";
import { apiRequest,ApiRequestError } from "@/shared/api/apiClient";
export async function classRequest<T>(
  action: string,
  params: Record<string, string> = {},
  body?: unknown,
) {
  const result = await apiRequest<T>(
    "/api/learner?" +
      new URLSearchParams({ resource: "classwork", action, ...params }),
    body === undefined
      ? undefined
      : { method: "POST", body: JSON.stringify(body) },
  );
  if (body !== undefined && action!=="pin-workflow" && action!=="reading-tick" && action!=="assistant-references" && typeof window !== "undefined") {
    window.dispatchEvent(new Event("classwork-change"));
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("eduflow-classwork");
      channel.postMessage("refresh");
      channel.close();
    }
  }
  return result;
}
export function observeClasswork(update: () => void) {
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("eduflow-classwork");
  channel?.addEventListener("message", update);
  const visible = () => {
    if (document.visibilityState === "visible") update();
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) update();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("pageshow", restored);
  window.addEventListener("online", update);
  window.addEventListener("focus", update);
  window.addEventListener("classwork-change", update);
  return () => {
    channel?.close();
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("pageshow", restored);
    window.removeEventListener("online", update);
    window.removeEventListener("focus", update);
    window.removeEventListener("classwork-change", update);
  };
}
export function useClassData<T>(
  action: string,
  params: Record<string, string>,
  generation = 0,
  enabled = true,
  identity = "",
  retainWhileChecking = false,
 ): { data?: T; error?: string; status?:number; checking?:boolean; reload(): void } {
  const query = new URLSearchParams(params).toString();
  const management=action==="owned-courses" && !!identity;
  const [changes, refresh] = useState(0);
  const reload = useCallback(() => refresh(n => n + 1), []);
  useEffect(() => {
    if (!enabled || (!management && !["counts","mine","delivery","groups","teaching-edition","task-editions","submission","roster","course-map","map-points","course-directory","platform-connections","recover-point","reusable-points"].includes(action))) return;
    return observeClasswork(reload);
  }, [enabled, action, reload,management]);
  const keepEditor=retainWhileChecking && action==="mine" && !query && !!identity;
  const key =
    identity + ":" + action + "?" + query + "#" + generation +
    (management || !keepEditor && ["submission","roster","groups","teaching-edition","task-editions","map-points","course-directory","mine","recover-point","reusable-points"].includes(action) ? "#"+changes : "");
  const [result, setResult] = useState<{
    key: string;
    changes:number;
    data?: T;
    error?: string;
    status?:number;
  }>();
  useEffect(() => {
    let live = true;
    if (!enabled) setResult(undefined);
    else void (action==="map-points"
        ? readMapPages(identity,offset=>classRequest(action,{offset:String(offset)}),()=>live) as Promise<T>
        : classRequest<T>(action,Object.fromEntries(new URLSearchParams(query))))
        .then((data) => {
          if (live) setResult({ key, changes, data });
        })
        .catch((e) => {
          if (live)
            setResult({
              key,changes,status:e instanceof ApiRequestError?e.status:undefined,
              error: e instanceof Error ? e.message : "读取失败，请重试。",
            });
        });
    return () => {
      live = false;
    };
  }, [action, key, query, enabled, changes, identity]);
  return enabled && result?.key === key ? { data:result.data,error:result.error,status:result.status,checking:result.changes!==changes,reload } : { reload };
}
export const statusText = (status?: string, started = false) =>
  status === "accepted"
    ? "已通过"
    : status === "needs_revision"
      ? "需修改"
      : status === "submitted"
        ? "待评价"
        : started
          ? "进行中"
          : "未提交";
export const durationText = (ms: number) =>
  ms < 1000 ? Math.round(ms) + " 毫秒" : (ms / 1000).toFixed(1) + " 秒";
