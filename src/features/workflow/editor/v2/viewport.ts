export type CanvasViewport = { x: number; y: number; zoom: number };
export type CanvasBounds = { x: number; y: number; width: number; height: number };
export type ScreenBox = { left: number; top: number; right: number; bottom: number };

const fallbackPadding = 16;

/** True when the whole flow bounds (and the requested padding) fit in the visible canvas. */
export function viewportShowsBounds(
  viewport: CanvasViewport,
  bounds: CanvasBounds,
  stage: ScreenBox,
  padding = fallbackPadding,
): boolean {
  if (!Number.isFinite(viewport.zoom) || viewport.zoom <= 0 || bounds.width < 0 || bounds.height < 0) return false;
  const left = bounds.x * viewport.zoom + viewport.x;
  const top = bounds.y * viewport.zoom + viewport.y;
  const right = (bounds.x + bounds.width) * viewport.zoom + viewport.x;
  const bottom = (bounds.y + bounds.height) * viewport.zoom + viewport.y;
  return left >= stage.left + padding && top >= stage.top + padding
    && right <= stage.right - padding && bottom <= stage.bottom - padding;
}

export const overviewFitOptions = { padding: 0.18, minZoom: 0.02, maxZoom: 1 } as const;

// Use a translation only. If a long flow cannot fit, favor its active step.
export function clearRunOverlay(boxes: ScreenBox[], focus: ScreenBox, free: ScreenBox) {
  function offset(start: "left" | "top", end: "right" | "bottom") {
    let low = Math.min(...boxes.map(box => box[start]));
    let high = Math.max(...boxes.map(box => box[end]));
    if (high - low > free[end] - free[start]) {
      low = focus[start];
      high = focus[end];
      // Include the final step if both it and the active step fit in the remaining space.
      const last = boxes[boxes.length - 1];
      if (last && Math.max(high, last[end]) - Math.min(low, last[start]) <= free[end] - free[start]) {
        low = Math.min(low, last[start]);
        high = Math.max(high, last[end]);
      }
    }
    return Math.max(free[start] - low, Math.min(0, free[end] - high));
  }
  return { dx: offset("left", "right"), dy: offset("top", "bottom") };
}

// Camera coordinates are relative to the stage. Only docked elements that
// overlap it take space, so an inspector in normal flow is not counted twice.
export function overviewRegion(stage:ScreenBox, side?:ScreenBox, bottom?:ScreenBox, toolbar?:ScreenBox, floating:readonly ScreenBox[]=[]){
  let right=stage.right, end=stage.bottom;
  if(side && side.left-stage.left>=200 && side.left<right && side.bottom>stage.top)right=side.left;
  for(const item of [bottom,toolbar]){
    if(item && item.top-stage.top>=120 && item.top<end && item.left<right)end=item.top;
  }
  // The add / data buttons can extend over both end nodes on a short screen.
  const top=floating.reduce((limit,item)=>item.left<right && item.right>stage.left && item.bottom<end
    ? Math.max(limit,item.bottom) : limit,stage.top);
  return {width:right-stage.left,height:end-top,offset:top-stage.top};
}
