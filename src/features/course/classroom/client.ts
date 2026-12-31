import { readMapPages } from "../learningPoints/mapPages";
import { useCallback, useEffect, useState } from "react";
import { apiRequest, ApiRequestError } from "@/shared/api/apiClient";
export function classReadProblem(reason: unknown, editing = false) {
  if (reason instanceof ApiRequestError) {
    if ([401, 403, 404].includes(reason.status)) return editing
      ? "课程已不可用或编辑权限已变化，已暂停保存。请核对权限后重试。"
      : "当前课程或任务不可用，请核对所在班级和访问权限。";
    if (reason.status === 409) return editing
      ? "课程版本已更新。已暂停保存，请先保留本页修改，再打开最新版本。"
      : "课程或任务版本已变化，请重新同步后核对。";
  }
  return editing
    ? "暂时无法核对编辑权限，请检查网络后重新同步。"
    : "暂时无法读取班课信息。请检查网络后重新同步，核对提交状态。";
}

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
  if (body !== undefined && action!=="pin-workflow" && action!=="reading-tick" && typeof window !== "undefined") {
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
): { data?: T; error?: string; reload(): void } {
  const query = new URLSearchParams(params).toString();
  const [changes, refresh] = useState(0);
  const reload = useCallback(() => refresh(n => n + 1), []);
  useEffect(() => {
    if (!enabled || !["counts","mine","delivery","groups","course-map","map-points","course-directory","platform-connections","recover-point","reusable-points"].includes(action)) return;
    return observeClasswork(reload);
  }, [enabled, action, reload]);
  const key =
    identity + ":" + action + "?" + query + "#" + generation +
    (["map-points","course-directory","recover-point","reusable-points"].includes(action) ? "#"+changes : "");
  const [result, setResult] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    let live = true;
    if (!enabled) setResult(undefined);
    else void (action==="map-points"
        ? readMapPages(identity,offset=>classRequest(action,{offset:String(offset)}),()=>live) as Promise<T>
        : classRequest<T>(action,Object.fromEntries(new URLSearchParams(query))))
        .then((data) => {
          if (live) setResult({ key, data });
        })
        .catch((e) => {
          if (live)
            setResult({
              key,
              error: ["mine", "delivery", "course-map", "own-submission"].includes(action)
                ? classReadProblem(e)
                : e instanceof Error ? e.message : "读取失败，请重试。",
            });
        });
    return () => {
      live = false;
    };
  }, [action, key, query, enabled, changes, identity]);
  return enabled && result?.key === key ? { ...result, reload } : { reload };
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
