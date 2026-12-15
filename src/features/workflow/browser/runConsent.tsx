import { createRoot } from "react-dom/client";
import canonicalize from "canonicalize";
import { browserModelBindingKey } from "@/shared/browser/modelProviderStore";
import { refs, type FileRef } from "../domain/v2/files";
import type { WorkflowDefinitionV2, JsonValue } from "../domain/v2/types";
import { WorkflowDialog } from "../editor/v2/WorkflowDialog";
import "../editor/v2/workflowTransfer.css";
import type { BrowserToolConnection, BrowserToolRequest } from "./browserToolTypes";
import { requestKeys } from "./jsonSlots";

export type RunApproval = { files:Set<string>; models:Set<string>; tools:Set<string>; expires?:number };
const fileKey=(file:FileRef)=>JSON.stringify([file.id,file.sha256]);
export function coveredFiles(approval:RunApproval,files:FileRef[]){
  return (approval.expires??Infinity)>Date.now() && files.every(file=>approval.files.has(fileKey(file)));
}
function toolKey(entry:BrowserToolConnection,ref:string,digest:string,fields:string[],modes:unknown){
  const key:unknown[]=[entry.url,entry.method,entry.transport,ref,digest,fields.sort()];
  if (modes && Object.keys(modes).length) key.push(canonicalize(modes));
  return JSON.stringify(key);
}
export function coveredTool(approval:RunApproval,entry:BrowserToolConnection,request:BrowserToolRequest){
  const modes=request.fileModes??{};
  return !request.dynamic && coveredFiles(approval,[...request.contextFiles??[],...refs(request.input)]) &&
    Object.entries(request.input).every(([name,value])=>!refs(value).length||Object.prototype.hasOwnProperty.call(modes,name)) &&
    approval.tools.has(toolKey(entry,request.ref,request.digest,Object.keys(request.input),modes));
}

// A preview is never persisted or sent to the worker. Rebuild from the frozen snapshot before launching.
export function runPlan(definitions:WorkflowDefinitionV2[],input:JsonValue,
  models:Record<string,{endpoint:string;model:string}>,connections:BrowserToolConnection[],account:string){
  const files=refs(input);
  const approved:RunApproval={files:new Set(files.map(fileKey)),models:new Set(),tools:new Set()};
  const targets=new Set<string>(), details=new Set<string>(), endpoints=new Set<string>();
  let extra=false;
  for(const n of definitions.flatMap(d=>d.nodes)){
    if(n.type==="core.llm"){
      const m=models[browserModelBindingKey(String(n.config.providerRef??""),String(n.config.modelRef??""))];
      if(!m)continue;
      const target=new URL(m.endpoint).host+" / "+m.model;
      if((n.config.modelParameters as Record<string,JsonValue>|undefined)?.rowCheck)details.add(n.label+" · 核对每批唯一标识，结果不符合要求时该批最多重新生成一次。");
      endpoints.add(m.endpoint);
      approved.models.add(target);
      targets.add(target+" · "+(n.inputs.attachments?"原件及提示词":"提示词及引用内容"));
    }
    const direct=n.type==="core.tool";
    for(const ref of direct?[n.config.toolRef]:Array.isArray(n.config.allowedToolRefs)?n.config.allowedToolRefs:[]){
      const c=connections.find(c=>c.tools.some(t=>t.ref===ref));
      const t=c?.tools.find(t=>t.ref===ref);
      if(!c||!t)continue;
      const readOnly=t.declaredReadOnly===true&&t.declaredDestructive!==true;
      const keys=requestKeys(n);
      const hasFile=n.config.fileModes && typeof n.config.fileModes==='object' && Object.keys(n.config.fileModes).length;
      const fixed=direct && !t.declaredDestructive && (readOnly || c.kind==="http" && c.method==="POST");
      targets.add(new URL(c.url).host+" · "+t.name+(hasFile?" · 发送原件":"")+(readOnly?"":" · 可能写入"));
      details.add(n.label+" · "+(c.kind==="http"?c.method:"MCP")+" · "+new URL(c.url).origin+" · "+(direct?keys.join("、"):"按需选择")+(hasFile?" · "+JSON.stringify(n.config.fileModes):""));
      if(fixed)approved.tools.add(toolKey(c,t.ref,t.contractDigest,keys,n.config.fileModes));
      else extra=true;
    }
  }
  const signature=canonicalize([account,definitions.map(d=>({...d,revision:0})),input,[...endpoints],[...approved.tools],[...targets]]);
  return {approved,signature,targets:[...targets],details:[...details],files:files.map(f=>f.name),extra};
}
export type RunPlan=ReturnType<typeof runPlan>;
export function ConsentSummary({plan}:{plan:RunPlan}){
  if(!plan.targets.length)return null;
  return <section className="wf-outbound"><strong>本次运行将使用</strong>
    {plan.targets.map(t=><div key={t}>{t}</div>)}
    <small>仅授权本次运行，包括分批处理和重试。相关数据将发送至上述服务，可能产生费用。</small>
    {plan.extra&&<small>动态选择、删除或其他未授权的操作会单独确认。</small>}
    <details><summary>查看发送详情</summary>{plan.files.length>0&&<p>涉及文件 · {plan.files.join("、")}</p>}
    {plan.details.map(t=><p key={t}>{t}</p>)}</details></section>
}
export async function approveRun(plan:RunPlan, accepted?:string){
  if(!plan.targets.length || (accepted && plan.signature===accepted))return plan.approved;
  const ok=await new Promise<boolean>(resolve=>{
    const host=document.createElement("div");
    document.body.append(host);
    const root=createRoot(host);
    function finish(value:boolean){root.unmount();host.remove();resolve(value)}
    root.render(<WorkflowDialog className="wf-transfer wf-consent" title="确认本次运行" showClose={false} onClose={()=>finish(false)}>
      <div className="wt-content"><ConsentSummary plan={plan}/></div>
      <footer><button type="button" onClick={()=>finish(false)}>取消</button>
      <button className="primary" type="button" onClick={()=>finish(true)}>确认并运行</button></footer>
    </WorkflowDialog>);
  });
  return ok?plan.approved:null;
}
