import type { WorkflowTransitionV2 } from "./types";

type RelationGraph = { nodes: readonly { id?: unknown; type?: unknown; config?: unknown }[] };

export const sendTargetEdgeId = (id: string) => `view-send-target:${id}`;
export const isSendTargetEdge = (id: string) => id.startsWith("view-send-target:");

/** The visual relation projects Send.config.target without adding a serial transition. */
export function sendTargetRelations(graph: RelationGraph): WorkflowTransitionV2[] {
  const ids = new Set(graph.nodes.map(node => node.id));
  return graph.nodes.flatMap(node => {
    if (node.type !== "control.send" || typeof node.id !== "string" || !node.config || typeof node.config !== "object") return [];
    const target = (node.config as { target?: unknown }).target;
    if (typeof target !== "string" || !ids.has(target)) return [];
    return [{ id: sendTargetEdgeId(node.id), from: node.id, outlet: "item", to: target }];
  });
}
