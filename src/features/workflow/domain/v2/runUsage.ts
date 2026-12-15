import type { WorkflowDefinitionV2, WorkflowStepV2 } from "./types";

// Resolve referenced model nodes against the exact versions frozen at run time.
export function runUsage(steps: readonly WorkflowStepV2[], definition: WorkflowDefinitionV2,
  references: readonly WorkflowDefinitionV2[]) {
  let calls = 0, tokens = 0, missingReceipts = 0;
  const definitions = [definition, ...references];
  for (const step of steps) {
    const frame = step.execution?.workflowPath?.slice(-1)[0];
    const graph = frame
      ? definitions.find(
          (d) =>
            d.workflowId === frame.workflowId &&
            d.revision === frame.revision,
        )
      : definition;
    if (
      !step.modelUsage &&
      (step.graphPath?.length ||
        graph?.nodes.find((n) => n.id === step.nodeId)?.type !== "core.llm")
    )
      continue;
    calls++;
    const usage = step.modelUsage
      ? step.modelUsage.totalTokens
      : step.output &&
          typeof step.output === "object" &&
          !Array.isArray(step.output)
        ? step.output.usageTokens
        : undefined;
    if (
      typeof usage === "number" &&
      Number.isSafeInteger(usage) &&
      usage >= 0
    )
      tokens += usage;
    else missingReceipts++;
  }
  return { calls, tokens, missingReceipts };
}
