import type { WorkflowDefinitionV2 as Graph, WorkflowNodeV2 as Node, JsonSchema } from "./types";
import { withModelState } from "./messageAuthoring";

const path = (field: string) => "/" + field.replace(/~/g,"~0").split("/").join("~1");
export function dispatchSource(graph: Graph, batch: Node) {
  const binding = batch.inputs.toolCalls;
  if (binding?.source !== "state") return;
  const writers = graph.nodes.filter(n => Object.keys(n.writes).some(k => path(k) === binding.pointer));
  const model = writers[0];
  if (writers.length !== 1 || model.type !== "core.llm" ||
    !Object.entries(model.writes).some(([key,value]) => path(key) === binding.pointer && value === "/toolCalls")) return;
  const upstream = new Set([batch.id]);
  for (const id of upstream) {
    for (const edge of graph.transitions) {
      if (edge.to === id && edge.outlet !== "failure") upstream.add(edge.from);
    }
  }
  return upstream.has(model.id) ? model : undefined;
}

// Only repair the unconfigured factory binding. Never repurpose a user field.
export function connectDispatch(graph: Graph, id: string, inserting = false): Graph {
  const batch = graph.nodes.find(n => n.id === id);
  if (!batch || batch.type !== "core.tool_dispatch" || (!inserting && dispatchSource(graph,batch))) return graph;
  const input = batch.inputs.toolCalls;
  if (input && (input.source !== "state" || input.pointer !== "/pendingCalls" || input.onMissing?.mode !== "error")) return graph;
  const incoming = graph.transitions.filter(t => t.to === id && t.outlet !== "failure");
  const model = graph.nodes.find(n => n.id === incoming[0]?.from);
  if (incoming.length !== 1 || model?.type !== "core.llm") return graph;
  const def = withModelState(graph);
  const fields = def.state.schema.properties as Record<string, JsonSchema>;
  const existing = Object.keys(model.writes).find(key => model.writes[key] === "/toolCalls");
  const used = (key: string) => def.nodes.some(n => key in n.writes) || key in def.state.inputBindings;
  let field = existing ?? "pendingCalls";
  const initial = def.state.initial[field];
  if (!existing && (used(field) || fields[field]?.type !== "array" || def.state.reducers[field]?.name !== "replace" ||
    !Array.isArray(initial) || initial.length)) {
    let i = 2;
    while (used("pendingCalls"+i) || ("pendingCalls"+i) in fields) i++;
    field = "pendingCalls"+i;
    fields[field] = { type:"array", title:model.label+" · 工具建议", items:{ type:"object" } };
    def.state.initial[field] = [];
    def.state.reducers[field] = { name:"replace",version:1 };
  }
  const next = {...def,nodes:def.nodes.map(n => {
    if (n.id === model.id && !existing) return {...n,writes:{...n.writes,[field]:"/toolCalls"}};
    if (n.id !== batch.id) return n;
    return {...n,inputs:{...n.inputs,toolCalls:{source:"state" as const,pointer:path(field),onMissing:{mode:"error" as const}}}};
  })};
  return dispatchSource(next,next.nodes.find(n => n.id === id)!) ? next : graph;
}
