import { readMapPages } from "../learningPoints/mapPages";
import { useCallback, useEffect, useState } from "react";
import { apiRequest,ApiRequestError,isTransportFailure,rethrowCommandFailure } from "@/shared/api/apiClient";

// A refused command or output read has no success notification. Recheck only
// the learner views that still have the same scope as when the request began.
const learnerViews = new Set<{action:string; id?:string; reload():void}>();
const deliveryWrites = new Set(["start","submit","withdraw","save-input","save-output","revoke-output"]);
export function classAccessDenied(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError &&
    (error.status === 404 && error.code === "class_not_found" ||
     error.status === 403 && error.code === "class_forbidden");
}

export async function classRequest<T>(
  action: string,
  params: Record<string, string> = {},
  body?: unknown,
) {
  const reading = (action === "reading-tick" || action === "complete-reading") &&
    !!(body as {accessId?: string} | undefined)?.accessId;
  const command = body !== undefined && !params.platform && (deliveryWrites.has(action) || reading);
  const receipt = action === "own-submission" && !!params.delivery;
  const outputRead = action === "outputs" && !params.platform && !!params.id;
  const views = command || receipt || outputRead ? [...learnerViews] : [];
  function recheck() {
    const delivery = views.find(view => view.action === "delivery");
    const target = receipt ? params.delivery : params.id;
    if ((receipt || outputRead) && !delivery) return;
    if (delivery && (!learnerViews.has(delivery) || target && target !== delivery.id)) return;
    for (const view of views) {
      if (receipt && view.action === "own-submission") continue;
      if (learnerViews.has(view)) view.reload();
    }
  }
  const result = await apiRequest<T>(
    "/api/learner?" +
      new URLSearchParams({ resource: "classwork", action, ...params }),
    body === undefined
      ? undefined
      : { method: "POST", body: JSON.stringify(body) },
  ).catch((error: unknown) => {
    // output_not_found concerns an individual source, not the delivery.
    if ((command || outputRead) && classAccessDenied(error) ||
        command && error instanceof ApiRequestError &&
        ["class_issue_changed","task_updated","class_task_locked","assignment_prerequisite_required"].includes(error.code ?? ""))
      recheck();
    if (command) rethrowCommandFailure(error);
    if ((body === undefined || action === "resolve") && isTransportFailure(error)) {
      throw Object.assign(new Error("暂时无法读取数据，请检查网络后重试。"), { cause: error });
    }
    throw error;
  });
  // A retained receipt authorizes history only. Recheck any active course,
  // but never make an automatic GET retry itself.
  if (receipt && (result as {historyOnly?:boolean})?.historyOnly) recheck();
  if (body !== undefined && action!=="resolve" && action!=="pin-workflow" && action!=="reading-tick" && action!=="assistant-references" && typeof window !== "undefined") {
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
    if (!enabled || (!management && !["counts","mine","delivery","groups","teaching-edition","task-editions","submission","own-submission","roster","course-map","map-points","course-directory","platform-connections","recover-point","reusable-points"].includes(action))) return;
    return observeClasswork(reload);
  }, [enabled, action, reload,management]);
  const keepEditor=retainWhileChecking && action==="mine" && !query && !!identity;
  const key =
    identity + ":" + action + "?" + query + "#" + generation +
    (management || !keepEditor && ["submission","own-submission","roster","groups","teaching-edition","task-editions","map-points","course-directory","mine","recover-point","reusable-points"].includes(action) ? "#"+changes : "");
  useEffect(() => {
    if (!enabled || !["mine","course-map","delivery","own-submission"].includes(action)) return;
    // A late response cannot invalidate a different account or location.
    const view = {action, id:params.id, reload};
    learnerViews.add(view);
    return () => { learnerViews.delete(view); };
  }, [action, enabled, key, reload, params.id]);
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
