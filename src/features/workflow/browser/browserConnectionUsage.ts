import type { AccountData } from "./BrowserWorkflowApi";
import type { BrowserToolConnection } from "./browserToolTypes";
import type { WorkflowDefinitionV2 } from "../domain/v2/types";
import { workflowResourceReferences } from "../domain/v2/resourceReferences";
import { workflowReferenceUsages } from "../domain/v2/workflowReferences";

export function connectionUsage(data: AccountData | undefined, connection: BrowserToolConnection, current?: WorkflowDefinitionV2) {
  const prefix = `browser:${connection.id}:${connection.version}:`;
  const used = new Set<string>();
  const runs = Object.values(data?.runs ?? {});
  function scan(root: WorkflowDefinitionV2, title: string) {
    const visited = new Set<string>();
    function visit(graph: WorkflowDefinitionV2) {
      const key = graph.workflowId + "@" + graph.revision;
      if (visited.has(key)) return;
      visited.add(key);
      for (const resource of workflowResourceReferences(graph)) {
        if (resource.kind !== "api" || !resource.ref.startsWith(prefix)) continue;
        for (const usage of resource.usages) used.add([title, ...(root === graph ? [] : [graph.name]), usage.label].join(" › "));
      }
      for (const child of workflowReferenceUsages(graph)) {
        const entry = data?.documents[child.workflowId];
        const doc = entry?.document.definition.revision === child.revision ? entry.document :
          entry?.previous?.find(d => d.definition.revision === child.revision) ??
          runs.find(r => r.run.workflowId === child.workflowId && r.run.revision === child.revision)?.snapshot;
        if (doc) visit(doc.definition);
      }
    }
    visit(root);
  }
  if (current) scan(current, current.name);
  for (const {document} of Object.values(data?.documents ?? {})) {
    if (!document.archived) scan(document.definition, document.definition.name);
  }
  for (const entry of runs) {
    if (!["waiting","queued","running"].includes(entry.run.status)) continue;
    for (const graph of [entry.snapshot.definition, ...Object.values(entry.definitions ?? {})]) scan(graph, graph.name + "（运行中）");
  }
  return [...used];
}
