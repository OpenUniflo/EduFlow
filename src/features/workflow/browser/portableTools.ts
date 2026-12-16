import canonicalize from "canonicalize";
import { publicServiceUrl } from "../domain/v2/portableResources";
import type { WorkflowDocumentV2, WorkflowTool } from "../domain/v2/types";
import type { BrowserToolConnection } from "./browserToolTypes";

// Match I/O and authority independent of transport. Execution still checks the local digest.
export async function describeTools(connections:BrowserToolConnection[]):Promise<WorkflowTool[]> {
  return Promise.all(connections.flatMap(c=>c.tools.map(async t=>{
    const operation=t.ref.slice(("browser:"+c.id+":"+c.version+":").length);
    const bytes=new TextEncoder().encode(canonicalize([t.inputSchema,t.outputSchema??{}]));
    const signature=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    const url=c.requiresLocalUrl?undefined:publicServiceUrl(c.url);
    return {...t,group:c.title,version:c.version,portable:{kind:c.kind,name:c.kind==="http"?"HTTP 接口":t.name,operation,
      method:c.method,auth:c.auth,...url?{url}:{},readOnly:t.declaredReadOnly===true,
      destructive:t.declaredDestructive===true,signature}};
  })));
}

export function withHints(doc:WorkflowDocumentV2,tools:WorkflowTool[]):WorkflowDocumentV2 {
  const hints:NonNullable<WorkflowDocumentV2["resourceHints"]>=[];
  for(const n of doc.definition.nodes){
    function add(ref:unknown,index?:number){
      const tool=tools.find(t=>t.ref===ref);
      if(tool?.portable){
        if(index===undefined&&n.config.contractDigest&&n.config.contractDigest!==tool.contractDigest)
          throw Error("「"+n.label+"」已变更，请重新选择工具。");
        hints.push({...tool.portable,node:n.id,...index===undefined?{}:{index}});
      }else if(typeof ref==="string"&&ref.startsWith("eflow:pending:")){
        const prior=doc.resourceHints?.find(h=>h.node===n.id&&h.index===index);
        if(prior)hints.push(prior);
      }
    }
    if(n.type==="core.tool")add(n.config.toolRef);
    if(Array.isArray(n.config.allowedToolRefs))n.config.allowedToolRefs.forEach(add);
  }
  return {...doc,resourceHints:hints};
}
