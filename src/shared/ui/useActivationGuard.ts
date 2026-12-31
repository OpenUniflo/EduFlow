import { useLayoutEffect, useRef, type MouseEvent } from "react";

type Press = { x: number; y: number; at: number };

export function isRepeatPress(previous: Press | null, event: Pick<MouseEvent, "timeStamp" | "clientX" | "clientY">) {
  return previous !== null && event.timeStamp - previous.at <= 350
    && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 6;
}

/**
 * Keep one gesture from activating the next control rendered at the same spot.
 * Scope to the action slot that survives a step change, never the whole page.
 * Separate taps can both report detail=1, especially after a remount.
 */
export function useActivationGuard(slot?: string | null) {
  const pointer = useRef<Press & { slot?: string | null } | null>(null);
  useLayoutEffect(() => {
    // A lazy task can finish mounting well after the receipt was dismissed.
    // Bind the protection to the arriving slot, if that click started the change.
    if (pointer.current && pointer.current.slot !== slot) {
      pointer.current.at = performance.now();
      pointer.current.slot = slot;
    }
  }, [slot]);
  return (event?: MouseEvent) => {
    if (!event?.detail) {
      pointer.current = null; // Keyboard and assistive activation are separate.
      return true;
    }
    const previous = pointer.current;
    const { clientX: x, clientY: y, timeStamp: at } = event;
    pointer.current = { x, y, at, slot };
    return !isRepeatPress(previous, event);
  };
}
