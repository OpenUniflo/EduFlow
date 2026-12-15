import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BaseEdge, EdgeLabelRenderer, Handle, Position, getBezierPath, type EdgeProps, type Node, type NodeProps, useReactFlow, useUpdateNodeInternals } from "@xyflow/react";
import { Bot, Check, ClipboardCheck, GitBranch, Hammer, Play, Braces, Route, GitFork, Combine, Send, Boxes, Code2, Move, Plus } from "lucide-react";
import type { WorkflowPortPlacement, WorkflowRouting } from "../../domain/v2/types";
import { automaticRouteCorridor, edgeAnchorGripPositions, nearestPortPlacement, portNormal, portPoint, routeEntersConnectedNode, type NodeBounds, type RoutePoint } from "./routing";
import { canvasPortSignature } from "./portReadiness";

export type CanvasNode = Node<{ label: string; type: string; summary: string; summaryMono?: boolean; active: boolean; spotlight?: boolean; edgeTarget?: boolean; statusText?: string; failed?: boolean; needsFix?: string; status?: string; missingModel?: boolean; onAddModel?: () => void; onConfigure?: () => void; onDelete?: () => void; onPortsReady?: (id: string, signature: string) => void; outlets: string[]; outletLabels?: Record<string, string>; sources?: Record<string, WorkflowPortPlacement>; targets?: { id: string; placement?: WorkflowPortPlacement }[] }>;
const positions = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };
function handleStyle(placement: WorkflowPortPlacement, round = false) {
  const point = portPoint({ x: 0, y: 0, width: 100, height: 100, round }, placement);
  return { left: `${point.x}%`, top: `${point.y}%`, right: "auto", bottom: "auto", transform: "translate(-50%, -50%)" };
}
type Endpoint = "source" | "target";
type AnchorPreview = { edgeId: string; nodeId: string; handleId?: string | null; end: Endpoint; placement: WorkflowPortPlacement };
const noAnchorPreview = () => undefined;

function createAnchorPreviewStore() {
  let current: AnchorPreview | undefined;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    publish(edgeId: string, next?: AnchorPreview) {
      if (!next && current?.edgeId !== edgeId) return;
      current = next;
      listeners.forEach(listener => listener());
    },
  };
}

const AnchorPreviewContext = createContext(createAnchorPreviewStore());

export function EdgeAnchorPreviewProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createAnchorPreviewStore);
  return <AnchorPreviewContext.Provider value={store}>{children}</AnchorPreviewContext.Provider>;
}

/** Only the node and edge under this gesture need to update as the pointer moves. */
function useAnchorPreview(matches: (preview: AnchorPreview) => boolean) {
  const store = useContext(AnchorPreviewContext);
  return useSyncExternalStore(store.subscribe, () => {
    const preview = store.read();
    return preview && matches(preview) ? preview : undefined;
  }, noAnchorPreview);
}

const icons = { "core.start": Play, "core.end": Check, "core.llm": Bot, "core.router": GitBranch, "core.tool": Hammer, "core.tool_dispatch": Route, "core.transform": Braces, "core.confirm": ClipboardCheck, "core.function":Code2, "core.subgraph":Boxes, "control.fork":GitFork, "control.join":Combine, "control.send":Send };
export function WorkflowNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const preview = useAnchorPreview(anchor => anchor.nodeId === id);
  const updateInternals = useUpdateNodeInternals();
  const portSignature = canvasPortSignature(data);
  const onPortsReady = data.onPortsReady;
  useEffect(() => {
    updateInternals(id);
    // The SDK schedules its handle measurement in the first animation frame.
    const frame = requestAnimationFrame(() => onPortsReady?.(id, portSignature));
    return () => cancelAnimationFrame(frame);
  }, [id,portSignature,updateInternals,onPortsReady]);
  const Icon = icons[data.type as keyof typeof icons] ?? Braces;
  const kind = data.type.split(".")[1];
  function stylePort(end: Endpoint, handleId: string, placement: WorkflowPortPlacement) {
    const shown = preview?.end === end && preview.handleId === handleId ? preview.placement : placement;
    return handleStyle(shown, kind === "start" || kind === "end");
  }
  return <div className={`wf-v2-node ${selected ? "selected" : ""} ${data.spotlight ? "spotlight" : ""} ${data.edgeTarget ? "edge-target" : ""} ${data.active ? "running" : ""} ${data.failed ? "failed" : ""} ${data.needsFix ? "needs-fix" : ""} ${data.status === "cancelled" ? "cancelled" : data.status === "interrupted" ? "interrupted" : data.status === "waiting" ? "waiting" : ""}`} data-kind={kind} data-status={data.status ?? (data.active ? "running" : data.failed ? "failed" : undefined)}><span className="wf-node-accent" aria-hidden="true" /><div className="wf-node-body"><div className="wf-node-head"><span className="wf-node-icon" aria-hidden="true"><Icon size={14} /></span><strong title={data.label}>{data.label}</strong>{data.needsFix ? <span className="wf-node-fix" role="status" title={data.needsFix}>需修复</span> : null}</div>{data.missingModel && data.onAddModel ? <button type="button" className="wf-node-model-cta nodrag nopan" onClick={event=>{event.stopPropagation();event.preventDefault();data.onAddModel?.();}}>选择模型</button> : <small className={`wf-node-summary${data.summaryMono ? " mono" : ""}`} title={data.summary}>{data.summary}</small>}</div>{data.type !== "core.start" && !data.targets?.length ? <Handle id="input" type="target" position={Position.Left} aria-label={`${data.label} 输入端口`} /> : null}{data.targets?.map(target => { const placement = target.placement ?? { side: "left", offset: .5 }; return <Handle key={target.id} id={`target-${target.id}`} type="target" position={positions[placement.side]} style={stylePort("target", `target-${target.id}`, placement)} aria-label={`${data.label} 已连接入口`} />; })}{data.outlets.map((outlet,index) => { const placement = data.sources?.[outlet] ?? { side: "right", offset: (index + 1) / (data.outlets.length + 1) }; const outletLabel = data.outletLabels?.[outlet] ?? (outlet === "default" ? "否则" : outlet); return <Handle key={outlet} id={outlet} type="source" position={positions[placement.side]} style={stylePort("source", outlet, placement)} aria-label={`${data.label} ${outletLabel} 输出端口`} title={outletLabel || "下一步"} />; })}{data.statusText ? <span className="wf-node-status">{data.statusText}</span> : data.status === "cancelled" ? <span className="wf-node-status">已取消</span> : data.status === "interrupted" ? <span className="wf-node-status">执行中断</span> : data.status === "waiting" ? <span className="wf-node-status">等待回应</span> : data.active ? <span className="wf-node-status">执行中</span> : data.failed ? <span className="wf-node-status">失败</span> : data.status === "completed" ? <span className="wf-node-status">已执行</span> : null}</div>;
}
export const EdgeEditingContext = createContext<(id: string, point: { x: number; y: number }, index: number, phase: "move" | "end") => void>(() => undefined);
export const EdgeInsertionContext = createContext<((id: string) => void) | null>(null);
export const EdgeAnchorContext = createContext<((id: string, end: Endpoint, placement: WorkflowPortPlacement) => void) | null>(null);

const arrowSides: Record<string, WorkflowPortPlacement["side"]> = {
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom",
};

function EdgeAnchorHandle({ end, bounds, center, placement, zoom, onPreview, onCommit }: {
  end: Endpoint; bounds: NodeBounds; center: RoutePoint; placement: WorkflowPortPlacement; zoom: number;
  onPreview: (placement?: WorkflowPortPlacement) => void;
  onCommit: (placement: WorkflowPortPlacement) => void;
}) {
  const { screenToFlowPosition } = useReactFlow();
  const drag = useRef<{ pointerId: number; start: RoutePoint; last: RoutePoint; initial: WorkflowPortPlacement; side: WorkflowPortPlacement["side"] } | null>(null);
  const normal = portNormal[placement.side];
  const label = end === "source" ? "调整来源端点位置" : "调整目标端点位置";

  function readPlacement(x: number, y: number, pointerId: number) {
    const current = drag.current;
    if (!current || current.pointerId !== pointerId || Math.hypot(x - current.start.x, y - current.start.y) < 3) return;
    const graphPoint = screenToFlowPosition({ x, y }, { snapToGrid: false });
    const delta = { x: x - current.last.x, y: y - current.last.y };
    const moved = Math.hypot(delta.x, delta.y) >= 1;
    const next = nearestPortPlacement(bounds, graphPoint, current.side, moved ? delta : undefined);
    if (moved) current.last = { x, y };
    current.side = next.side;
    return next;
  }

  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    onPreview();
  }

  return <button type="button" className="nodrag nopan wf-edge-anchor" aria-label={label}
    title={`${label} · 沿节点边缘拖动`}
    style={{ transform: `translate(${center.x}px, ${center.y}px) scale(${1 / zoom}) translate(-50%, -50%)` }}
    onClick={event => event.stopPropagation()}
    onPointerDown={event => {
      if (event.button !== 0 || drag.current) return;
      event.preventDefault(); event.stopPropagation();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY };
      drag.current = { pointerId: event.pointerId, start, last: start, initial: placement, side: placement.side };
    }}
    onPointerMove={event => {
      if (drag.current?.pointerId !== event.pointerId) return;
      onPreview(readPlacement(event.clientX, event.clientY, event.pointerId));
    }}
    onPointerUp={event => {
      if (drag.current?.pointerId !== event.pointerId) return;
      event.stopPropagation();
      const initial = drag.current.initial;
      const next = readPlacement(event.clientX, event.clientY, event.pointerId);
      cancel();
      if (next && (next.side !== initial.side || Math.abs(next.offset - initial.offset) > 0.001)) onCommit(next);
    }}
    onPointerCancel={cancel} onLostPointerCapture={cancel}
    onKeyDown={event => {
      if (event.key === "Escape" && drag.current) {
        event.stopPropagation();
        event.currentTarget.releasePointerCapture(drag.current.pointerId);
        cancel();
        return;
      }
      const side = arrowSides[event.key];
      if (!side) return;
      event.preventDefault(); event.stopPropagation();
      if (event.altKey) { onCommit({ side, offset: placement.offset }); return; }
      const parallel = Boolean(normal.x) === (side === "top" || side === "bottom");
      if (!parallel) return;
      const delta = (side === "top" || side === "left" ? -1 : 1) * (event.shiftKey ? 0.1 : 0.025);
      const offset = Math.max(0, Math.min(1, placement.offset + delta));
      if (offset !== placement.offset) onCommit({ side: placement.side, offset });
    }}><Move size={13} aria-hidden="true"/></button>;
}

export function WorkflowEdge(props: EdgeProps) {
  const editing = useContext(EdgeEditingContext);
  const insert = useContext(EdgeInsertionContext);
  const moveAnchor = useContext(EdgeAnchorContext);
  const previewStore = useContext(AnchorPreviewContext);
  const activePreview = useAnchorPreview(preview => Boolean(props.selected) && preview.edgeId === props.id);
  useEffect(() => {
    const clear = () => previewStore.publish(props.id);
    if (!props.selected) clear();
    return clear;
  }, [previewStore, props.id, props.selected]);
  const routing = props.data?.routing as WorkflowRouting | undefined;
  const points = routing?.mode === "manual" ? routing.points ?? [] : [];
  const sourceBounds = props.data?.sourceBounds as NodeBounds | undefined;
  const targetBounds = props.data?.targetBounds as NodeBounds | undefined;
  const bounds = [sourceBounds, targetBounds].filter((bounds): bounds is NodeBounds => Boolean(bounds));
  const sourcePlacement = activePreview?.end === "source" ? activePreview.placement : routing?.source;
  const targetPlacement = activePreview?.end === "target" ? activePreview.placement : routing?.target;
  const source = activePreview?.end === "source" && sourceBounds ? portPoint(sourceBounds, activePreview.placement) : { x: props.sourceX, y: props.sourceY };
  const target = activePreview?.end === "target" && targetBounds ? portPoint(targetBounds, activePreview.placement) : { x: props.targetX, y: props.targetY };
  const sourcePosition = sourcePlacement ? positions[sourcePlacement.side] : props.sourcePosition;
  const targetPosition = targetPlacement ? positions[targetPlacement.side] : props.targetPosition;
  const automatic = getBezierPath({
    sourceX: source.x, sourceY: source.y, targetX: target.x, targetY: target.y,
    sourcePosition, targetPosition,
    curvature: routing?.mode === "manual" ? 0.28 : 0.34,
    ...automaticRouteCorridor(source, target, sourcePosition, targetPosition, bounds),
  });
  const all = [source, ...points, target];
  const invalidRoute = Boolean(points.length && routeEntersConnectedNode(all, bounds));
  const path = points.length && !invalidRoute ? all.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ") : automatic[0];
  const labelX = !invalidRoute && points[0]?.x !== undefined ? points[0].x : automatic[1]; const labelY = !invalidRoute && points[0]?.y !== undefined ? points[0].y : automatic[2];
  const highlighted = Boolean(props.selected || props.data?.hovered);
  const sourceNormal = portNormal[sourcePosition];
  const outletLabel = { x: source.x + 23 * sourceNormal.x, y: source.y + 23 * sourceNormal.y - 14 };
  const zoom = Number(props.data?.zoom ?? 1);
  const gripPositions = props.selected && moveAnchor ? edgeAnchorGripPositions(source, sourcePosition, target, targetPosition, zoom) : undefined;
  function anchor(end: Endpoint, bounds: NodeBounds | undefined, point: RoutePoint, side: WorkflowPortPlacement["side"], configured?: WorkflowPortPlacement) {
    if (!bounds || !gripPositions || !moveAnchor) return null;
    const placement = configured ?? nearestPortPlacement(bounds, point, side);
    return <EdgeAnchorHandle end={end} bounds={bounds} center={gripPositions[end]} placement={placement} zoom={zoom}
      onPreview={placement => previewStore.publish(props.id, placement ? {
        edgeId: props.id, end, placement,
        nodeId: end === "source" ? props.source : props.target,
        handleId: end === "source" ? props.sourceHandleId : props.targetHandleId,
      } : undefined)}
      onCommit={placement => moveAnchor(props.id, end, placement)}/>;
  }
  return <><BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} interactionWidth={28} style={{ ...props.style, strokeWidth: highlighted ? 2.4 : 1.5, ...(highlighted ? { stroke: "var(--brand)" } : {}) }} /><EdgeLabelRenderer>
    {anchor("source", sourceBounds, source, sourcePosition, sourcePlacement)}
    {anchor("target", targetBounds, target, targetPosition, targetPlacement)}
    {props.label ? <span className={`wf-edge-label wf-outlet-label ${highlighted ? "selected" : ""}`} style={{ transform: `translate(-50%, -50%) translate(${outletLabel.x}px,${outletLabel.y}px)` }}>{props.label}</span> : null}
    {invalidRoute ? <span role="status" title="控制点或线段进入相连节点，当前显示已回退为自动走线；请调整控制点或恢复自动走线。" className="wf-edge-label routing-warning" style={{ transform: `translate(-50%, -50%) translate(${labelX}px,${labelY - 14}px)` }}>路径已自动调整</span> : null}
    {insert && props.selected && props.data?.insertable ? <button type="button" className="nodrag nopan wf-edge-insert" aria-label="在这条连线上添加步骤" title="在线上插入步骤" style={{ transform: `translate(-50%, -50%) translate(${labelX}px,${labelY - 30}px)` }} onClick={event => { event.stopPropagation(); insert(props.id); }}><Plus size={16} aria-hidden="true"/></button> : null}
    {insert && props.selected ? (points.length ? points : [{ x: automatic[1], y: automatic[2] }]).map((point,index) => <button key={index} className="nodrag nopan wf-edge-control" aria-label={`调整连线控制点 ${index + 1}`} style={{ transform: `translate(-50%, -50%) translate(${point.x}px,${point.y}px)` }} onKeyDown={event => {
    const moves: Record<string, [number, number]> = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }; const delta = moves[event.key]; if (!delta) return;
    event.preventDefault(); event.stopPropagation(); const distance = event.shiftKey ? 1 : 10; editing(props.id, { x: point.x + delta[0] * distance, y: point.y + delta[1] * distance }, index, "end");
  }} onPointerDown={event => {
    event.preventDefault(); event.stopPropagation(); const start = { x: event.clientX, y: event.clientY }; const zoom = Number(props.data?.zoom ?? 1);
    const move = (next: PointerEvent) => editing(props.id, { x: point.x + (next.clientX - start.x) / zoom, y: point.y + (next.clientY - start.y) / zoom }, index, "move");
    const end = (next: PointerEvent) => { editing(props.id, { x: point.x + (next.clientX - start.x) / zoom, y: point.y + (next.clientY - start.y) / zoom }, index, "end"); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", end, { once: true });
  }}>↔</button>) : null}</EdgeLabelRenderer></>;
}
