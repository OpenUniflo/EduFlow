import type { WorkflowPortPlacement } from "../../domain/v2/types";

export type RoutePoint = { x: number; y: number };
export type NodeBounds = RoutePoint & { width: number; height: number; round?: boolean };
type Side = WorkflowPortPlacement["side"];
const sides: Side[] = ["left", "top", "right", "bottom"];
export const portNormal: Record<Side, RoutePoint> = {
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 },
};
const ratio = (value: number) => Math.min(1, Math.max(0, value));

/** Keep the layout grips separately clickable when their screen-space boxes meet. */
export function edgeAnchorGripPositions(source: RoutePoint, sourceSide: Side, target: RoutePoint, targetSide: Side, zoom: number) {
  const pad = 19 / zoom;
  const center = (point: RoutePoint, side: Side) => ({ x: point.x + portNormal[side].x * pad, y: point.y + portNormal[side].y * pad });
  const start = center(source, sourceSide);
  const end = center(target, targetSide);
  // The toolbar uses 24-pixel square buttons. Leave a little space between them.
  const separation = 28 / zoom;
  if (Math.abs(start.x - end.x) < separation && Math.abs(start.y - end.y) < separation) {
    const axis = Math.abs(source.x - target.x) >= Math.abs(source.y - target.y) ? "y" : "x";
    const delta = end[axis] - start[axis];
    const shift = (separation - Math.abs(delta)) / 2 * (delta < 0 ? -1 : 1);
    start[axis] -= shift;
    end[axis] += shift;
  }
  return { source: start, target: end };
}

export function portPoint(bounds: NodeBounds, { side, offset }: WorkflowPortPlacement): RoutePoint {
  const normal = portNormal[side];
  let x = normal.x ? (normal.x + 1) / 2 : offset;
  let y = normal.y ? (normal.y + 1) / 2 : offset;
  if (bounds.round) {
    const scale = 0.5 / Math.hypot(x - 0.5, y - 0.5);
    x = 0.5 + (x - 0.5) * scale;
    y = 0.5 + (y - 0.5) * scale;
  }
  return { x: bounds.x + x * bounds.width, y: bounds.y + y * bounds.height };
}

/** Snap to the perimeter of this node, even if the pointer is above another node. */
export function nearestPortPlacement(bounds: NodeBounds, point: RoutePoint, preferredSide: Side, pointerDelta?: RoutePoint): WorkflowPortPlacement {
  let x = (point.x - bounds.x) / bounds.width;
  let y = (point.y - bounds.y) / bounds.height;
  if (bounds.round) {
    const radius = Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5));
    if (radius) { x = 0.5 + (x - 0.5) * 0.5 / radius; y = 0.5 + (y - 0.5) * 0.5 / radius; }
  }
  const projected = { x: bounds.x + x * bounds.width, y: bounds.y + y * bounds.height };
  const candidate = (side: Side) => {
    const normal = portNormal[side];
    const offset = ratio(normal.x ? y : x);
    const placement = { side, offset };
    const anchor = portPoint({ ...bounds, round: false }, placement);
    const beyondSide = (projected.x - anchor.x) * normal.x + (projected.y - anchor.y) * normal.y > 0.01;
    const motion = pointerDelta && beyondSide ? pointerDelta.x * normal.x + pointerDelta.y * normal.y : 0;
    return { placement, anchor, motion, distance: Math.hypot(anchor.x - projected.x, anchor.y - projected.y) };
  };
  return sides.reduce((best, side) => {
    const next = candidate(side);
    if (next.distance + 0.01 < best.distance) return next;
    // Outside a corner both adjacent sides can project to the same point.
    // Follow the direction of the gesture when it is crossing onto the next side.
    const sameCorner = next.anchor.x === best.anchor.x && next.anchor.y === best.anchor.y;
    return sameCorner && next.motion > Math.max(0, best.motion) + 0.5 ? next : best;
  }, candidate(preferredSide)).placement;
}

/** Supply an outside corridor to React Flow's router for a backwards, opposing-port edge. */
export function automaticRouteCorridor(source: RoutePoint, target: RoutePoint, sourcePosition: string, targetPosition: string, bounds: NodeBounds[]) {
  const backwardsHorizontal = sourcePosition === "right" && targetPosition === "left" && source.x >= target.x || sourcePosition === "left" && targetPosition === "right" && source.x <= target.x;
  const backwardsVertical = sourcePosition === "bottom" && targetPosition === "top" && source.y >= target.y || sourcePosition === "top" && targetPosition === "bottom" && source.y <= target.y;
  if (bounds.length && backwardsHorizontal) return { centerY: Math.max(...bounds.map(box => box.y + box.height)) + 36 };
  if (bounds.length && backwardsVertical) return { centerX: Math.max(...bounds.map(box => box.x + box.width)) + 36 };
  return {};
}

/** Manual routing is a display preference. Invalid segments fall back to React Flow routing. */
export function routeEntersConnectedNode(points: RoutePoint[], bounds: NodeBounds[]): boolean {
  return bounds.some(box => points.slice(1).some((end, index) => {
    const start = points[index];
    if (box.round) {
      const x = (start.x - box.x) * 2 / box.width - 1;
      const y = (start.y - box.y) * 2 / box.height - 1;
      const dx = (end.x - start.x) * 2 / box.width;
      const dy = (end.y - start.y) * 2 / box.height;
      const t = ratio(-(x * dx + y * dy) / (dx * dx + dy * dy || 1));
      return Math.hypot(x + t * dx, y + t * dy) < 0.999;
    }
    let first = 0; let last = 1;
    for (const axis of ["x", "y"] as const) {
      const minimum = box[axis] + .01;
      const maximum = box[axis] + (axis === "x" ? box.width : box.height) - .01;
      const delta = end[axis] - start[axis];
      if (!delta) { if (start[axis] <= minimum || start[axis] >= maximum) return false; }
      else { const a = (minimum - start[axis]) / delta; const b = (maximum - start[axis]) / delta; first = Math.max(first, Math.min(a, b)); last = Math.min(last, Math.max(a, b)); }
      if (last < first) return false;
    }
    return last >= first;
  }));
}
