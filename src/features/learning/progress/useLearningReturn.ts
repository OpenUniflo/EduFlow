import { useCallback, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/** Capture only a direct push from the source. Deep links, new tabs and
 * subsequent visits still have the explicit, validated destination. */
export function learningOrigin(returnTo?: string) {
  if (!returnTo || typeof window === "undefined") return;
  const { pathname, search, hash } = window.location;
  const index: unknown = window.history.state?.idx;
  return returnTo === pathname + search + hash && typeof index === "number" ? index : undefined;
}

export function useLearningReturn(destination: string) {
  const navigate = useNavigate();
  const { key, state } = useLocation();
  const leaving = useRef<string | null>(null);
  return useCallback(() => {
    if (leaving.current === key) return;
    leaving.current = key;
    const same = state?.returnTo === destination;
    if (same && typeof state?.learningOrigin === "number" && state.learningOrigin + 1 === window.history.state?.idx) {
      navigate(-1);
    } else {
      navigate(destination, { replace: true, state: same ? state?.returnState : undefined });
    }
  }, [destination, key, navigate, state]);
}
