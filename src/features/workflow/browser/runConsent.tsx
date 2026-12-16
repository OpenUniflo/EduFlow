import { createRoot } from "react-dom/client";
import canonicalize from "canonicalize";
import { browserModelBindingKey } from "@/shared/browser/modelProviderStore";
import { refs, type FileRef } from "../domain/v2/files";
import type { WorkflowDefinitionV2, JsonValue } from "../domain/v2/types";
import { WorkflowDialog } from "../editor/v2/WorkflowDialog";
import "../editor/v2/workflowTransfer.css";
import type { BrowserToolConnection, BrowserToolRequest } from "./browserToolTypes";
import { requestKeys } from "./jsonSlots";

export class ApprovalMismatch extends Error {
  constructor() { super("文件、账号、接收方或发送方式发生变化，已停止运行。请重新启动并确认。"); }
}
export const modelGrant = (endpoint: string, model: string, original: boolean) =>
  JSON.stringify([endpoint, model, original ? "original" : "prompt"]);
export type RunApproval = { account?: string; files:Set<string>; models:Set<string>; tools:Set<string>; dynamic?: Set<string>; expires?:number };
const fileKey=(file:FileRef)=>JSON.stringify([file.id,file.sha256]);
export function coveredFiles(approval:RunApproval,files:FileRef[]){
  return (approval.expires??Infinity)>Date.now() && files.every(file=>approval.files.has(fileKey(file)));
}
function toolKey(entry:BrowserToolConnection,ref:string,digest:string,fields:string[],modes:unknown){
  const key:unknown[]=[entry.url,entry.method,entry.transport,ref,digest,fields.sort()];
  if (modes && Object.keys(modes).length) key.push(canonicalize(modes));
  return JSON.stringify(key);
}
function dynamicKey(c:BrowserToolConnection,ref:string) {
  const t=c.tools.find(t=>t.ref===ref);
  return JSON.stringify([c.id,c.version,c.kind,c.auth,c.headerName,c.url,c.method,c.transport,ref,t?.contractDigest,
    t?.declaredReadOnly===true,t?.declaredDestructive===true,canonicalize(t?.inputSchema??{})]);
}

export function dynamicPolicy(approval:RunApproval,account:string,entry:BrowserToolConnection,request:BrowserToolRequest){
  const tool=entry.tools.find(t=>t.ref===request.ref);
  if(!request.dynamic || approval.account!==account || !tool || request.digest!==tool.contractDigest ||
    tool.declaredDestructive || tool.available===false || entry.method==="DELETE" || request.fileModes || request.keepEmptyQuery ||
    refs(request.input).length || !coveredFiles(approval,request.contextFiles??[]) ||
    !approval.dynamic?.has(dynamicKey(entry,request.ref))) throw new ApprovalMismatch();
  return tool.declaredReadOnly===true ? "read" : "confirm";
}

let lastConfirmation=Promise.resolve();
export function confirmDynamic(entry:BrowserToolConnection,request:BrowserToolRequest,signal:AbortSignal) {
  const pending=lastConfirmation.then(()=>new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted();
    const host=document.createElement("div");
    document.body.append(host);
    const root=createRoot(host);
    const cancel=()=>finish(false);
    function finish(ok:boolean){
      signal.removeEventListener("abort",cancel);
      root.unmount(); host.remove();
      if(ok)resolve(); else reject(new DOMException("已取消工具调用。","AbortError"));
    }
    signal.addEventListener("abort",cancel,{once:true});
    root.render(<WorkflowDialog className="wf-transfer wf-consent" title="确认这一次工具调用" showClose={false} onClose={cancel}>
      <div className="wt-content"><strong>{entry.title} · {entry.tools.find(t=>t.ref===request.ref)?.name} · v{entry.version}</strong>
        <p>{entry.kind==="mcp"?"MCP":entry.method} · {new URL(entry.url).origin}</p>
        <p>此工具可能写入外部数据。请核对即将发送的参数。</p>
        <pre className="wf-call-arguments">{JSON.stringify(request.input,null,2)}</pre></div>
      <footer><button type="button" onClick={cancel}>取消</button><button type="button" className="primary" onClick={()=>finish(true)}>仅允许这一次</button></footer>
    </WorkflowDialog>);
  }));
  lastConfirmation=pending.catch(()=>undefined);
  return pending;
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
  const files=[...new Map([...refs(input), ...refs(definitions)].map(file=>[file.id, file])).values()];
  const approved:RunApproval={account,files:new Set(files.map(fileKey)),models:new Set(),tools:new Set(),dynamic:new Set()};
  const targets=new Set<string>(), details=new Set<string>(), endpoints=new Set<string>();
  let extra=false;
  for(const n of definitions.flatMap(d=>d.nodes)){
    if(n.type==="core.llm"){
      const m=models[browserModelBindingKey(String(n.config.providerRef??""),String(n.config.modelRef??""))];
      if(!m)continue;
      const target=new URL(m.endpoint).host+" / "+m.model;
      if((n.config.modelParameters as Record<string,JsonValue>|undefined)?.rowCheck)details.add(n.label+" · 核对每批唯一标识，结果不符合要求时该批最多重新生成一次。");
      endpoints.add(m.endpoint);
      approved.models.add(modelGrant(m.endpoint,m.model,false));
      if (n.inputs.attachments) approved.models.add(modelGrant(m.endpoint,m.model,true));
      details.add(n.label + " · " + new URL(m.endpoint).origin + " · " + m.model);
      targets.add(target+" · "+(n.inputs.attachments?"原件及提示词":"提示词及引用内容"));
    }
    const direct=n.type==="core.tool";
    for(const ref of direct?[n.config.toolRef]:Array.isArray(n.config.allowedToolRefs)?n.config.allowedToolRefs:[]){
      const c=connections.find(c=>c.tools.some(t=>t.ref===ref));
      const t=c?.tools.find(t=>t.ref===ref);
      if(!c||!t)continue;
      const readOnly=t.declaredReadOnly===true&&t.declaredDestructive!==true;
      if(n.type==="core.llm")continue;
      if(n.type==="core.tool_dispatch"){
        if(t.declaredDestructive || c.method==="DELETE")throw Error("动态批次不能使用破坏性工具，请移除「"+t.name+"」。");
        approved.dynamic!.add(dynamicKey(c,t.ref));
        targets.add(c.title+" · "+t.name+" · v"+c.version+" · "+new URL(c.url).origin+(readOnly?" · 本次允许自动只读调用":" · 逐次确认参数"));
        extra=true;
        continue;
      }
      const keys=requestKeys(n);
      const hasFile=n.config.fileModes && typeof n.config.fileModes==='object' && Object.keys(n.config.fileModes).length;
      const fixed=direct && !t.declaredDestructive;
      targets.add(new URL(c.url).host+" · "+t.name+(hasFile?" · 发送原件":"")+(readOnly?"":" · 可能写入"));
      details.add(n.label+" · "+(c.kind==="http"?c.method:"MCP")+" · "+new URL(c.url).origin+" · "+(direct?keys.join("、"):"按需选择")+(hasFile?" · "+JSON.stringify(n.config.fileModes):""));
      if(fixed)approved.tools.add(toolKey(c,t.ref,t.contractDigest,keys,n.config.fileModes));
      else extra=true;
    }
  }
  const signature=canonicalize([account,definitions,input,[...endpoints],[...approved.tools],[...approved.dynamic??[]],[...targets]]);
  return {approved,signature,targets:[...targets],details:[...details],files:files.map(f=>f.name),extra};
}
export type RunPlan=ReturnType<typeof runPlan>;
export function ConsentSummary({plan}:{plan:RunPlan}){
  if(!plan.targets.length && !plan.files.length)return null;
  return <section className="wf-outbound"><strong>本次运行将使用</strong>
    {plan.targets.map(t=><div key={t}>{t}</div>)}
    {plan.files.length>0&&<p>涉及文件 · {plan.files.join("、")}</p>}
    <small>{plan.targets.length ? "仅授权本次运行，包括分批处理和重试。相关数据将发送至上述服务，可能产生费用。" : "文件仅在本机读取。"}</small>
    {plan.extra&&<small>确认即授权上述只读工具在本次运行中按需调用。可能写入或未标明只读时逐次确认，破坏性调用已禁用。</small>}
    <details><summary>查看发送详情</summary>
    {plan.details.map(t=><p key={t}>{t}</p>)}</details></section>
}
export async function approveRun(plan:RunPlan, accepted?:string){
  if((!plan.targets.length && !plan.files.length) || (accepted && plan.signature===accepted))return plan.approved;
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
