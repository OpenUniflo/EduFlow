import { sendTargetEdgeId } from "../../domain/v2/sendProjection";
import type { EditorSnapshot } from "../../application/v2/editorHistory";
import { connectDispatch } from "../../domain/v2/dispatchBinding";
import { insertAuthoringNode } from "../../domain/v2/messageAuthoring";
import type { WorkflowDefinitionV2, WorkflowNodeV2 } from "../../domain/v2/types";

export function insertionOutlet(type: string): string | undefined {
  if (["core.end", "control.fork", "control.join", "control.send"].includes(type)) return undefined;
  return type === "core.router" ? "default" : "next";
}

function usesSimpleLayout(definition: WorkflowDefinitionV2, editor: EditorSnapshot["editor"]): boolean {
  if (Object.values(editor.edges).some(edge => edge.routing?.mode === "manual")) return false;
  const successors = new Map(definition.transitions.map(edge => [edge.from, edge.to]));
  if (successors.size !== definition.transitions.length || successors.size !== definition.nodes.length - 1) return false;
  const visited = new Set<string>();
  let nodeId: string | undefined = definition.entryNodeId;
  while (nodeId && !visited.has(nodeId)) { visited.add(nodeId); nodeId = successors.get(nodeId); }
  return !nodeId && visited.size === definition.nodes.length;
}

/** A join waits for exactly the nodes connected to it. Only edited connections update the saved contract. */
export function syncJoinPredecessors(definition: WorkflowDefinitionV2, transitions: WorkflowDefinitionV2["transitions"]): WorkflowDefinitionV2 {
  const incoming = (edges: WorkflowDefinitionV2["transitions"], nodeId: string) => new Set(edges.filter(edge => edge.to === nodeId).map(edge => edge.from));
  return { ...definition, transitions, nodes: definition.nodes.map(node => {
    if (node.type !== "control.join") return node;
    const before = incoming(definition.transitions, node.id);
    const after = incoming(transitions, node.id);
    if (before.size === after.size && [...after].every(from => before.has(from))) return node;
    const additions = [...after].filter(from => !before.has(from));
    const previous = Array.isArray(node.config.waitFor) ? node.config.waitFor : [...before];
    const waitFor = previous.flatMap(from => typeof from === "string" && after.has(from) ? [from] : additions.splice(0, 1));
    for (const from of after) if (!waitFor.includes(from)) waitFor.push(from);
    return { ...node, config: { ...node.config, waitFor: [...new Set(waitFor)] } };
  }) };
}

export function insertOnEdge(current: EditorSnapshot, node: WorkflowNodeV2, edgeId: string): EditorSnapshot {
  const { definition, editor } = current;
  const edge = definition.transitions.find(item => item.id === edgeId);
  const outlet = insertionOutlet(node.type);
  if (!edge || !outlet) return current;
  const downstreamId = `${node.id}-${outlet}`;
  let layout = editor.nodes;
  let point = additionPosition(current);
  const source = editor.nodes[edge.from];
  const target = editor.nodes[edge.to];
  const spacing = 260;
  if (source && target && Math.abs(source.y - target.y) < 16 && target.x > source.x) {
    if (usesSimpleLayout(definition, editor) && target.x - source.x < 2 * spacing) {
      point = { x: source.x + spacing, y: source.y };
      const shift = point.x + spacing - target.x;
      layout = Object.fromEntries(Object.entries(layout).map(([id, value]) => [
        id, value.x >= target.x && Math.abs(value.y - target.y) < 16 ? { ...value, x: value.x + shift } : value,
      ]));
    } else if (target.x - source.x >= 2 * spacing) {
      const midpoint = { x: (source.x + target.x) / 2, y: source.y };
      if (Object.values(layout).every(value => Math.abs(value.x - midpoint.x) >= spacing || Math.abs(value.y - midpoint.y) >= 140)) point = midpoint;
    }
  }
  const inserted = insertAuthoringNode({ ...current, editor: { ...editor, nodes: layout } }, node, point.x, point.y, { defaultOutput: node.type !== "core.subgraph" });
  const transitions = inserted.definition.transitions.map(item => item.id === edgeId ? { ...item, to: node.id } : item);
  const previousRouting = editor.edges[edgeId]?.routing;
  return {
    definition: connectDispatch(syncJoinPredecessors(inserted.definition, [...transitions, { id: downstreamId, from: node.id, outlet, to: edge.to }]), node.id,true),
    editor: { ...inserted.editor, edges: {
      ...editor.edges,
      [edgeId]: { routing: { version: 1, mode: "auto", ...(previousRouting?.source ? { source: previousRouting.source } : {}) } },
      [downstreamId]: { routing: { version: 1, mode: "auto", ...(previousRouting?.target ? { target: previousRouting.target } : {}) } },
    } },
  };
}

/** Place a disconnected addition before the end column without moving existing nodes. */
export function additionPosition(current: EditorSnapshot): { x: number; y: number } {
  const end = current.definition.nodes.find(node => node.type === "core.end");
  const endPoint = end ? current.editor.nodes[end.id] : undefined;
  const x = Math.max(80, (endPoint?.x ?? 640) - 280);
  let y = endPoint?.y ?? 160;
  // Conservative card footprint plus clearance, independent of selection/panels.
  const points = Object.values(current.editor.nodes);
  while (points.some(point => Math.abs(point.x - x) < 260 && Math.abs(point.y - y) < 220)) y += 220;
  return { x, y };
}

/** A canvas deletion, including all incident transitions, is one history transaction. */
export function removeCanvasElements(current: EditorSnapshot, nodeIds: string[], edgeIds: string[] = []): EditorSnapshot {
  const removedNodes = new Set(nodeIds);
  const removedEdges = new Set(edgeIds);
  for (const edge of current.definition.transitions) if (removedNodes.has(edge.from) || removedNodes.has(edge.to)) removedEdges.add(edge.id);
  return {
    definition: syncJoinPredecessors({ ...current.definition, nodes: current.definition.nodes.filter(node => !removedNodes.has(node.id)).map(node=>node.type==="control.send"&&(removedNodes.has(String(node.config.target))||removedEdges.has(sendTargetEdgeId(node.id)))?{...node,config:{...node.config,target:""}}:node) }, current.definition.transitions.filter(edge => !removedEdges.has(edge.id))),
    editor: { ...current.editor, nodes: Object.fromEntries(Object.entries(current.editor.nodes).filter(([id]) => !removedNodes.has(id))), edges: Object.fromEntries(Object.entries(current.editor.edges).filter(([id]) => !removedEdges.has(id))) },
  };
}
