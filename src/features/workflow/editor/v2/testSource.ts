import type {
  WorkflowDefinitionV2,
  WorkflowNodeV2,
  JsonValue,
} from "../../domain/v2/types";
import { readOutputPointer, type RunStepInput } from "../../domain/v2/runData";
import { obj } from "../../domain/v2/files";
import { putValue } from "./SchemaForm";

// Use resolved inputs of the selected invocation, never the run's final State.
// A run that stopped before this node may still have produced the needed values.
export function testSource(
  graph: WorkflowDefinitionV2,
  node: WorkflowNodeV2,
  steps: readonly RunStepInput[],
  path: string[],
) {
  const scoped = steps.filter(
    (s) => JSON.stringify(s.graphPath ?? []) === JSON.stringify(path),
  );
  const target = [...scoped]
    .reverse()
    .find((s) => s.nodeId === node.id && s.input !== undefined);
  const prior = target ? scoped.slice(0, scoped.indexOf(target)) : scoped;
  let state: JsonValue = { ...graph.state.initial };
  for (const [key, b] of Object.entries(node.inputs)) {
    if (b.source !== "state" || !b.pointer) continue;
    const field = b.pointer
      .split("/")[1]
      .replace(/~1/g, "/")
      .replace(/~0/g, "~");
    const exact = obj(target?.input)[key];
    if (exact !== undefined) {
      state = putValue(state, b.pointer, exact);
      continue;
    }
    if (
      graph.state.reducers[field] &&
      graph.state.reducers[field].name !== "replace"
    )
      continue;
    for (const step of [...prior].reverse()) {
      if (!["success", "completed"].includes(step.status)) continue;
      const output = graph.nodes.find((n) => n.id === step.nodeId)?.writes[
        field
      ];
      if (output === undefined) continue;
      const value = readOutputPointer(step.output, output);
      if (value !== undefined) state = { ...obj(state), [field]: value };
      break;
    }
  }
  return state;
}
