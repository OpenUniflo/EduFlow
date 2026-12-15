import { expect, it } from "vitest";
import { getSmoothStepPath, Position } from "@xyflow/react";
import { automaticRouteCorridor, edgeAnchorGripPositions, nearestPortPlacement, portPoint, routeEntersConnectedNode } from "./routing";

const node = { x: 100, y: 200, width: 240, height: 120 };

it("staggers close horizontal or vertical grips at low zoom", () => {
  const horizontal = edgeAnchorGripPositions({ x: 0, y: 0 }, "right", { x: 84, y: 4 }, "left", 0.5);
  expect(horizontal.source.x).toBe(38);
  expect(horizontal.target.x).toBe(46);
  expect((horizontal.target.y - horizontal.source.y) * 0.5).toBe(28);

  const vertical = edgeAnchorGripPositions({ x: 0, y: 0 }, "bottom", { x: 4, y: 84 }, "top", 0.5);
  expect(vertical.source.y).toBe(38);
  expect(vertical.target.y).toBe(46);
  expect((vertical.target.x - vertical.source.x) * 0.5).toBe(28);
});

it("leaves grips next to their own ports when the buttons already fit", () => {
  expect(edgeAnchorGripPositions({ x: 0, y: 0 }, "right", { x: 84, y: 4 }, "left", 1)).toEqual({
    source: { x: 19, y: 0 }, target: { x: 65, y: 4 },
  });
});
it.each([
  [{ x: 160, y: 180 }, "top", 0.25],
  [{ x: 400, y: 290 }, "right", 0.75],
  [{ x: 280, y: 500 }, "bottom", 0.75],
  [{ x: 10, y: 230 }, "left", 0.25],
] as const)("projects the pointer %j onto its node's %s side", (point, side, offset) => {
  expect(nearestPortPlacement(node, point, "left")).toEqual({ side, offset });
});

it.each([
  ["right", { x: 359, y: 328 }, { x: 0, y: 2 }, "bottom", 1],
  ["left", { x: 81, y: 328 }, { x: 0, y: 2 }, "bottom", 0],
  ["bottom", { x: 347, y: 339 }, { x: 2, y: 0 }, "right", 1],
  ["top", { x: 92, y: 181 }, { x: -2, y: 0 }, "left", 0],
] as const)("turns from %s through an outside corner in the drag direction", (side, point, delta, next, offset) => {
  expect(nearestPortPlacement(node, point, side, delta)).toEqual({ side: next, offset });
});

it("keeps the current side while moving along it before reaching the corner", () => {
  const placement = nearestPortPlacement(node, { x: 359, y: 313 }, "right", { x: 0, y: 3 });
  expect(placement.side).toBe("right");
  expect(placement.offset).toBeCloseTo(113 / 120);
});

it("keeps an exact corner on the current side and rounds terminal node anchors", () => {
  expect(nearestPortPlacement(node, { x: 90, y: 190 }, "top")).toEqual({ side: "top", offset: 0 });
  const circle = { x: 0, y: 0, width: 64, height: 64, round: true };
  const placement = nearestPortPlacement(circle, { x: 88, y: 50 }, "right");
  const anchor = portPoint(circle, placement);
  expect(Math.hypot(anchor.x - 32, anchor.y - 32)).toBeCloseTo(32);
  expect(routeEntersConnectedNode([anchor, { x: 88, y: 50 }], [circle])).toBe(false);
});

it("rejects the observed route from a top port into its own node and permits outside routes", () => {
  const bounds = [{ x: 260, y: 148, width: 170, height: 150 }, { x: 480, y: 160, width: 170, height: 171.3 }];
  expect(routeEntersConnectedNode([{x:345,y:148},{x:345,y:218.65},{x:565,y:331.3}], bounds)).toBe(true);
  expect(routeEntersConnectedNode([{x:345,y:148},{x:345,y:120},{x:700,y:120},{x:700,y:360},{x:565,y:360},{x:565,y:331.3}], bounds)).toBe(false);
});
it("detects a segment crossing a moved node even when all control points are outside", () => {
  expect(routeEntersConnectedNode([{x:0,y:0},{x:300,y:0}], [{x:100,y:-50,width:100,height:100}])).toBe(true);
  expect(routeEntersConnectedNode([{x:0,y:-50},{x:300,y:-50}], [{x:100,y:-50,width:100,height:100}])).toBe(false);
});

it("keeps the real backwards loop outside both connected nodes using the SDK router", () => {
  const bounds = [{ x: 828, y: 228, width: 170, height: 150 }, { x: 260, y: 200, width: 170, height: 171 }];
  const source = { x: 998, y: 303 }; const target = { x: 260, y: 260 };
  const [path] = getSmoothStepPath({ sourceX: source.x, sourceY: source.y, targetX: target.x, targetY: target.y, sourcePosition: Position.Right, targetPosition: Position.Left, ...automaticRouteCorridor(source, target, "right", "left", bounds) });
  const numbers = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const points = Array.from({ length: numbers.length / 2 }, (_, index) => ({ x: numbers[index * 2], y: numbers[index * 2 + 1] }));
  expect(routeEntersConnectedNode(points, bounds)).toBe(false);
});
