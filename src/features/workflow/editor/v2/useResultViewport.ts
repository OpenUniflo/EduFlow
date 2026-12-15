import { useLayoutEffect, useRef, type RefObject } from "react";
import { clearRunOverlay, type CanvasViewport } from "./viewport";

type Camera = {
  getViewport(): CanvasViewport;
  setViewport(next: CanvasViewport, options: { duration: number; interpolate: "linear" }): Promise<boolean>;
};

// A panel owns only the temporary translation. User pan/zoom releases it.
export function useResultViewport(rootRef: RefObject<HTMLElement | null>, graphRef: RefObject<Camera | null>,
  key: string, overlay: "side" | "bottom" | "cover" | null, focusId?: string) {
  const original = useRef<{ key: string; view: CanvasViewport } | null>(null);
  const manual = useRef(false);
  useLayoutEffect(() => {
    const root = rootRef.current, graph = graphRef.current;
    const stage = root?.querySelector<HTMLElement>(".wf-v2-graph-stage");
    if (original.current?.key !== key) original.current = null;
    if (!root || !graph || !stage) return;
    // A full-screen mobile inspector hides the graph. Keep the dock camera
    // intact behind it until the user returns to the canvas.
    if (overlay === "cover") return;
    // React Flow's smooth interpolation briefly zooms out even for pure pans.
    const pan = {duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 240,
      interpolate: "linear"} as const;
    if (!overlay) {
      if (original.current && original.current.view.zoom === graph.getViewport().zoom) {
        void graph.setViewport(original.current.view, pan);
      }
      original.current = null;
      return;
    }
    const surface = root.querySelector<HTMLElement>(overlay === "side" ? ".wf-v2-inspector:not(.closed), [data-wf-side-panel]:not([hidden])" : ".wf-feedback");
    if (!surface) return;
    manual.current = false;
    let frame = 0;
    const measure = () => {
      if (manual.current || graphRef.current !== graph) return;
      const area = stage.getBoundingClientRect();
      const current = graph.getViewport();
      if (original.current && original.current.view.zoom !== current.zoom) original.current = null;
      const initial = original.current?.view ?? current;
      const list = Array.from(stage.querySelectorAll<HTMLElement>(".react-flow__node"));
      if (!list.length || !area.height || !area.width) return;
      // React Flow mounts bubbles in its viewport portal, beside the nodes.
      const bubbles = new Map(Array.from(stage.querySelectorAll<HTMLElement>("[data-bubble-node]"),
        element => [element.dataset.bubbleNode, element.getBoundingClientRect()]));
      const dx0 = initial.x - current.x, dy0 = initial.y - current.y;
      const boxes = list.map(node => {
        const rect = node.getBoundingClientRect();
        const bubble = bubbles.get(node.dataset.id) ?? rect;
        return { left: Math.min(rect.left, bubble.left) + dx0, top: Math.min(rect.top, bubble.top) + dy0,
          right: Math.max(rect.right, bubble.right) + dx0, bottom: Math.max(rect.bottom, bubble.bottom) + dy0 };
      });
      const selected = list.findIndex(node => node.dataset.id === focusId);
      const focus = boxes[selected] ?? boxes[Math.floor(boxes.length / 2)];
      // offsetTop is independent of the slide-in animation.
      const parent = surface.offsetParent?.getBoundingClientRect() ?? area;
      const dockTop = parent.top + surface.offsetTop;
      const free = {left: area.left + 16, top: area.top + 68,
        right: (overlay === "side" ? parent.left + surface.offsetLeft : area.right) - 16,
        bottom: (overlay === "bottom" ? dockTop : area.bottom - 56) - 16};
      if (free.right <= free.left || free.bottom <= free.top) return;
      const { dx, dy } = clearRunOverlay(boxes, focus, free);
      const target = { x: initial.x + dx, y: initial.y + dy, zoom: initial.zoom };
      if (Math.abs(target.x - current.x) < 1 && Math.abs(target.y - current.y) < 1) return;
      original.current = { key, view: initial };
      void graph.setViewport(target, pan);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      // Wait for the first React Flow transform after a physical resize.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(measure); });
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(stage);
    observer.observe(surface);
    const observeContent = () => {
      stage.querySelectorAll(".react-flow__node,[data-bubble-node]").forEach(item => observer.observe(item));
    };
    observeContent();
    const content = new MutationObserver(changes => {
      if (changes.some(change => [...change.addedNodes,...change.removedNodes].some(node =>
        node instanceof Element && (node.matches(".react-flow__node,[data-bubble-node]") ||
          node.querySelector(".react-flow__node,[data-bubble-node]"))))) {
        observeContent();
        schedule();
      }
    });
    content.observe(stage, {childList:true, subtree:true});
    return () => { cancelAnimationFrame(frame); observer.disconnect(); content.disconnect(); };
  }, [key, overlay, focusId, graphRef, rootRef]);
  return () => { manual.current = true; original.current = null; };
}
