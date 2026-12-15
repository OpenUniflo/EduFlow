import { z } from "zod";
import { syncableBrowserUrl } from "./syncedBrowserConnections.js";
import type { WorkflowDocumentV2, WorkflowTool } from "./types.js";

// Public addresses are optional instructions, never credentials or authority to connect.
export function publicServiceUrl(value:string) {
  try {
    const projected=syncableBrowserUrl(value);
    const url=new URL(value);
    if(projected.requiresLocalUrl || url.search || /\.(local|internal|lan|localhost)$/i.test(url.hostname) || /%|;|@/.test(url.pathname))return;
    return projected.url;
  } catch {return}
}
export const resourceHintSchema=z.object({
  node:z.string().min(1).max(256),
  index:z.number().int().nonnegative().optional(),
  kind:z.enum(["http","mcp"]),
  name:z.string().min(1).max(240),
  operation:z.string().min(1).max(240),
  method:z.enum(["GET","POST","PUT","PATCH","DELETE"]),
  auth:z.enum(["none","oauth","header","bearer"]),
  url:z.string().max(2000).refine(url=>url===publicServiceUrl(url)).optional(),
  readOnly:z.boolean(), destructive:z.boolean(),
  signature:z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
export type ResourceHint=z.infer<typeof resourceHintSchema>;
export function hintsFor(doc:WorkflowDocumentV2) {
  const hints=z.array(resourceHintSchema).max(1000).parse(doc.resourceHints??[]);
  const seen=new Set<string>();
  for(const item of hints){
    const key=JSON.stringify([item.node,item.index]);
    const n=doc.definition.nodes.find(n=>n.id===item.node);
    if(seen.has(key)||!n||(item.index===undefined?n.type!=="core.tool":
      !Array.isArray(n.config.allowedToolRefs)||item.index>=n.config.allowedToolRefs.length))
      throw Error("资源说明与工作流步骤不匹配，请重新导出。");
    seen.add(key);
  }
  return hints;
}
export function matchesHint(hint:ResourceHint,tool:WorkflowTool) {
  const actual=tool.portable;
  return !!actual && actual.kind===hint.kind && actual.operation===hint.operation &&
    actual.method===hint.method && actual.signature===hint.signature &&
    actual.readOnly===hint.readOnly && actual.destructive===hint.destructive &&
    (!hint.url || hint.url===actual.url);
}
