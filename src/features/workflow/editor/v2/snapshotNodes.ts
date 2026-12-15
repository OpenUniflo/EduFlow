import type { WorkflowDocumentV2 } from "../../domain/v2/types";
import { nodeOutlets, outletDisplayName } from "../../domain/v2/authoring";
import { sendTargetRelations } from "../../domain/v2/sendProjection";
import { nodeCardSummary } from "../../domain/v2/nodeSummary";
import type { CanvasNode } from "./WorkflowGraph";

export function snapshotNodes(document: WorkflowDocumentV2): CanvasNode[] {
  const outlets = nodeOutlets;
  const transitions = [
    ...document.definition.transitions,
    ...sendTargetRelations(document.definition),
  ];
  return document.definition.nodes.map((node, index) => {
    const summary = nodeCardSummary(node);
    return {
      id: node.id,
      type: "workflowV2",
      position: document.editor.nodes[node.id] ?? {
        x: 80 + index * 240,
        y: 160,
      },
      data: {
        label: node.label,
        type: node.type,
        summary: summary.text,
        summaryMono: summary.mono,
        active: false,
        outlets: outlets(node),
        outletLabels: Object.fromEntries(
          outlets(node).map((outlet) => [
            outlet,
            node.type === "control.send" && outlet === "next"
              ? "下一步"
              : outletDisplayName(node, outlet),
          ]),
        ),
        sources: Object.fromEntries(
          transitions
            .filter(
              (edge) =>
                edge.from === node.id &&
                document.editor.edges[edge.id]?.routing?.source,
            )
            .map((edge) => [
              edge.outlet,
              document.editor.edges[edge.id].routing!.source!,
            ]),
        ),
        targets: transitions
          .filter((edge) => edge.to === node.id)
          .map((edge, index, list) => ({
            id: edge.id,
            placement: document.editor.edges[edge.id]?.routing?.target ?? {
              side: "left",
              offset: (index + 1) / (list.length + 1),
            },
          })),
      },
    };
  });
}
