import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { useLocation } from "react-router-dom";
import { clearCourseEnterSnapshot, readCourseEnterSnapshot } from "./courseTransition";

type EnterPhase = "start" | "run" | "settle" | "done";

/** Only an authorized viewer can provide the exact edition key. The map
 * transition carries presentation data and cannot grant access to a course. */
export function useCourseTransition(pageRef: RefObject<HTMLElement | null>, sceneKey: string | undefined,
  ready: boolean, reducedMotion: boolean) {
  const {state}=useLocation();
  const [initial] = useState(() => sceneKey && state?.courseEntry?.source === "archive"
    ? {key:sceneKey,snapshot:readCourseEnterSnapshot(sceneKey)} : null);
  const enterSnapshot = initial && initial.key === sceneKey ? initial.snapshot : null;
  const [enterPhase, setEnterPhase] = useState<EnterPhase>(enterSnapshot?.cards.length && !reducedMotion ? "start" : "done");
  const [enterTargets, setEnterTargets] = useState<Record<string, { left: number; top: number; width: number; height: number }>>({});
  const [enterFrame, setEnterFrame] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [entering, setEntering] = useState(Boolean(enterSnapshot?.cards.length) && !reducedMotion);

  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page || !enterSnapshot) return;
    const rect = page.getBoundingClientRect();
    setEnterFrame({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  }, [pageRef,enterSnapshot]);

  useEffect(() => {
    if (!enterSnapshot?.cards.length || !sceneKey) return;
    // The mounted viewer owns this snapshot from now on. A later open or
    // switch between route and tree must never replay the original map.
    clearCourseEnterSnapshot(sceneKey);
    if (reducedMotion) {
      setEnterPhase("done");
      setEntering(false);
      return;
    }
    if (!ready) return;
    let cancelled = false;
    let runTimer = 0;
    let finishTimer = 0;
    let settleTimer = 0;
    let retryTimer = 0;
    let attempts = 0;
    const finish = () => {
      if (cancelled) return;
      setEnterPhase("done");
      setEntering(false);
    };
    let lastSignature = "";
    let stableSamples = 0;
    const measure = () => {
      if (cancelled) return;
      attempts += 1;
      const targets: Record<string, { left: number; top: number; width: number; height: number }> = {};
      enterSnapshot.cards.forEach((card) => {
        // Exclude the entry overlay, which mirrors the same ids while it is on
        // screen; the real stage card is the measurement target.
        const element = pageRef.current?.querySelector<HTMLElement>(`[data-stage-node="true"][data-stage-id="${CSS.escape(card.id)}"]`);
        if (!element) return;
        const rect = element.getBoundingClientRect();
        if (rect.width > 2 && rect.height > 2) targets[card.id] = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      });
      // Do not start the hand-off until the real course cards exist. Until then
      // the Archive snapshot stays fully visible, so the page can never blank
      // while the graph/ELK layout is still resolving.
      const measured = Object.keys(targets).length >= Math.min(10, enterSnapshot.cards.length)
        && pageRef.current?.querySelector(".ef-imm-chapter-label");
      if (!measured && attempts < 30) {
        retryTimer = window.setTimeout(measure, 90);
        return;
      }
      // The first stage frame can measure before the shell/stage resize has
      // settled (356px narrower, different fit). Only commit rectangles that
      // are stable across consecutive frames; otherwise the overlay lands on
      // stale coordinates and the real cards jump at settle.
      const signature = enterSnapshot.cards.map((card) => {
        const rect = targets[card.id];
        return rect ? `${card.id}:${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.width)}:${Math.round(rect.height)}` : "";
      }).join("|");
      if (signature !== lastSignature) {
        lastSignature = signature;
        stableSamples = 0;
        retryTimer = window.setTimeout(measure, 80);
        return;
      }
      stableSamples += 1;
      if (stableSamples < 2) {
        retryTimer = window.setTimeout(measure, 80);
        return;
      }
      setEnterTargets(targets);
      runTimer = window.setTimeout(() => {
        if (cancelled) return;
        setEnterPhase("run");
        // The stage stays fully hidden until the overlay reaches the exact card
        // rectangles; then both cross-fade for ~160ms. No huge mid-transition
        // frame can appear over the Archive assistant.
        finishTimer = window.setTimeout(() => {
          if (cancelled) return;
          setEnterPhase("settle");
          // Reveal the real stage in the same commit that starts fading the
          // overlay. Keeping `entering` until after the overlay hid made a
          // fully empty frame for those 220ms.
          setEntering(false);
          settleTimer = window.setTimeout(finish, 300);
        }, 700);
      }, 50);
    };
    const outer = window.setTimeout(measure, 60);
    const fallback = window.setTimeout(finish, 6000);
    return () => {
      cancelled = true;
      clearTimeout(outer);
      clearTimeout(retryTimer);
      clearTimeout(runTimer);
      clearTimeout(finishTimer);
      clearTimeout(settleTimer);
      clearTimeout(fallback);
    };
  }, [sceneKey, ready, enterSnapshot, reducedMotion, pageRef]);

  if (import.meta.env.DEV) (window as unknown as { __efEnter?: unknown }).__efEnter = {
    phase: enterPhase,
    entering,
    cards: enterSnapshot?.cards.length ?? 0,
    frame: enterFrame,
    overlayCards: typeof document === "undefined" ? 0 : document.querySelectorAll(".ef-imm-enter-card").length
  };

  const enterOverlay = enterSnapshot && enterPhase !== "done" ? (
    <div
      className={`ef-imm-enter ${enterPhase === "run" ? "is-run" : ""} ${enterPhase === "settle" ? "is-settle" : ""}`}
      aria-hidden="true"
      style={enterFrame ? { left: `${enterFrame.left}px`, top: `${enterFrame.top}px`, width: `${enterFrame.width}px`, height: `${enterFrame.height}px` } : undefined}
    >
      {enterSnapshot.cards.map((card) => {
        const target = enterPhase === "run" || enterPhase === "settle" ? enterTargets[card.id] : undefined;
        const rect = target ?? card;
        const left = (enterFrame ? rect.left - enterFrame.left : rect.left);
        const top = (enterFrame ? rect.top - enterFrame.top : rect.top);
        const scale = Math.max(0.05, rect.width / 176);
        // Uniform scale keeps the snapshot text at the same size as the real
        // course card. Height is compensated on the element so the box still
        // reaches the target rectangle without squashing the glyphs.
        return (
          <div
            key={card.id}
            className={`ef-imm-enter-card ${enterPhase === "run" || enterPhase === "settle" ? "is-run" : ""}`}
            data-status={card.status}
            style={{
              transform: `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px) scale(${scale.toFixed(3)})`,
              height: `${Math.max(20, rect.height / scale).toFixed(1)}px`
            }}
          >
            <span className="ef-imm-node-dot" aria-hidden="true" />
            <span className="ef-imm-node-copy"><strong>{card.title}</strong></span>
            {card.current ? <span className="ef-imm-enter-badge">当前</span> : null}
          </div>
        );
      })}
    </div>
  ) : null;

  return {enterSnapshot, enterPhase, entering: !!enterSnapshot && entering, enterOverlay};
}
