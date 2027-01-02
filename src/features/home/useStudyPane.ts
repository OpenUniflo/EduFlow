import { useCallback, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import type { StudyTarget } from "@/features/course/classroom/classStudyPlan";
type Page = StudyTarget & { scope: string; fromPoint: boolean };

export function useStudyPane(scope: string, ready: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  const state: Page | undefined = location.state?.study;
  const page = state?.scope === scope && typeof state.point === "string" ? state : undefined;
  const pane = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, { top: number; focus?: string }>());
  const switching = useRef(false);
  const key = JSON.stringify([scope, page?.point, page?.activity, page?.id]);
  const last = useRef({target:"",at:-Infinity,neighbor:false});
  const lastBack = useRef(-Infinity);

  useLayoutEffect(() => {
    switching.current = false;
    const el = pane.current;
    if (!el || !ready) return;
    const saved = positions.current.get(key);
    const focus = saved?.focus && [...el.querySelectorAll<HTMLElement>("[data-point]")].find(node => node.dataset.point === saved.focus);
    if (saved) el.scrollTop = saved.top;
    else if (!page) {
      const current = el.querySelector<HTMLElement>("[data-locate]") ?? el.querySelector<HTMLElement>("[aria-current=step]");
      if (current && current.offsetTop > el.clientHeight * .7) el.scrollTop = current.offsetTop - el.clientHeight * .35;
    }
    if (focus || page || saved) (focus || el).focus({ preventScroll: true });
    // A keyed pane can be detached before a parent layout cleanup runs.
    // Record offsets while it is mounted, including browser Back and swipe.
    const record = () => {
      const active = el.querySelector<HTMLElement>(":focus");
      positions.current.set(key, {top:el.scrollTop, focus:active?.dataset.point});
    };
    el.addEventListener("scroll",record);
    el.addEventListener("focusin",record);
    return () => {
      el.removeEventListener("scroll",record);
      el.removeEventListener("focusin",record);
    };
  }, [key, ready]);

  const go = (target: StudyTarget, replace = false) => {
    const id=JSON.stringify([scope,target.point,target.activity,target.id]);
    if (switching.current || key===id || ((last.current.target===id || (replace && last.current.neighbor)) && performance.now()-last.current.at<220)) return false;
    const el = pane.current;
    if (el) positions.current.set(key, {top:el.scrollTop, focus:el.querySelector<HTMLElement>(":focus")?.dataset.point});
    last.current = {target:id,at:performance.now(),neighbor:replace};
    switching.current = true;
    const study: Page = { ...target, scope, fromPoint: !!target.activity && !!page && !page.activity };
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash },
      { replace, state: { ...location.state, study } });
    return true;
  };
  // Successive levels share a back button in the same position. A double
  // click must not unwind the point, the route and the source panel together.
  const backOr = useCallback((fallback?: () => void) => {
    if (switching.current || performance.now() - lastBack.current < 240) return;
    lastBack.current = performance.now();
    if (!page) return fallback?.();
    switching.current = true;
    navigate(-1);
  }, [navigate, page]);
  return { pane, key, page, go, back: () => backOr(), backOr };
}
export type StudyNavigation = ReturnType<typeof useStudyPane>;
