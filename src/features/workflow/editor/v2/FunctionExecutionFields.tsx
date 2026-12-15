import { useEffect, useState } from "react";
import { workflowApiV2 } from "../../application/v2/useWorkflowV2Controller";
import { workflowErrorMessage } from "../../repository/v2/WorkflowApiV2";
import type { JsonSchema, JsonValue, WorkflowEnvironment, WorkflowNodeV2 } from "../../domain/v2/types";
import { InterfaceSchema } from "./GraphInterfaceFields";
import { reconcileToolInputs } from "../../domain/v2/toolParams";
import { browserFirstRelease } from "@/shared/browser/release";
export const browserFunctionTemplate = {
  implementation: "code",
  language: "javascript",
  code: "function process(input, context) { return { result: { value: input.value ?? 0 } }; }",
};
export type FunctionVersion = {ref:string;version:number;name?:string;language:string;disabled?:boolean;purpose?:string;inputSchema?:JsonSchema;outputSchema?:JsonSchema};
export type Extensions = {functions:FunctionVersion[];reducers:{name:string;version:number}[];runtime:{available:Record<string,boolean>;limits:Record<string,number>};connections:{connectionKey:string;ref:string;version:number;disabled:boolean;hasCredential:boolean;content:Record<string,JsonValue>}[];environment?:WorkflowEnvironment};
export function useExtensions(environmentRef?:string, binding?:string) {
  const [data,setData]=useState<Extensions|null>(null);const [error,setError]=useState("");const [generation,refresh]=useState(0);
  useEffect(()=>{let active=true;if(!environmentRef)return;workflowApiV2.extensions<Extensions>(environmentRef).then(value=>{if(active){setData(value);setError("");}}).catch(reason=>{if(active)setError(workflowErrorMessage(reason));});return()=>{active=false;};},[environmentRef,generation,binding]);
  return {data,error,refresh:()=>refresh(n=>n+1)};
}
export function FunctionExecutionFields({node,environmentRef,onChange,onEditFunction,part="all"}:{node:WorkflowNodeV2;environmentRef?:string;onChange:(patch:Partial<WorkflowNodeV2>)=>void;onEditFunction?:(ref:string,version:number)=>void;part?:"resource"|"rules"|"all"}) {
 const c=node.config;
 const binding=c.implementation==="registered"?`${c.functionRef}@${c.functionVersion}`:undefined;
 const {data,error,refresh}=useExtensions(browserFirstRelease || part === "resource" && c.implementation === "code" || part === "rules" && c.implementation === "registered" ? undefined : environmentRef,binding);const [purpose,setPurpose]=useState("node");const [drafts,setDrafts]=useState<Record<string,string>>({});const [ref,setRef]=useState("");const [version,setVersion]=useState(1);const [status,setStatus]=useState("");const [busy,setBusy]=useState(false);
 const update=(patch:Record<string,JsonValue>)=>onChange({config:{...c,...patch}});
 if (browserFirstRelease) {
   const supported = c.implementation === "code" && c.language === "javascript";
   if (!supported) return <>
     <p>此配置需要原有执行环境。浏览器运行使用隔离的 JavaScript。</p>
     <button type="button" onClick={() => update(browserFunctionTemplate)}>改为 JavaScript 脚本</button>
   </>;
   if (part === "resource") return <p>在浏览器本机执行 JavaScript</p>;
   return <>
     <label>函数代码<textarea className="wf-code-input" aria-label="函数代码" spellCheck={false} value={String(c.code ?? "")} onChange={event => update({ code: event.target.value })}/></label>
     <small>实现 process(input, context) 并返回字段对象。脚本使用启动输入和流程状态，在隔离环境运行，内存上限 24 MB，单次最多 2 秒。</small>
   </>;
 }
 const choose = (value: string) => {
   const selected = data?.functions.find(item => `${item.ref}@${item.version}` === value);
   if (!selected) return;
   const inputSchema = selected.inputSchema ?? { type: "object" };
   const { inputs } = reconcileToolInputs((c.inputSchema as JsonSchema | undefined) ?? {}, inputSchema, node.inputs);
   onChange({ config: { implementation: "registered", functionRef: selected.ref, functionVersion: selected.version,
     inputSchema, ...(selected.outputSchema ? { outputSchema: selected.outputSchema } : {}),
     ...(c.authoring ? { authoring: c.authoring } : {}) }, inputs });
 };
 const publish=async()=>{if(!environmentRef)return;setBusy(true);setStatus("");try{await workflowApiV2.extension(environmentRef,{action:"publish",kind:"function",ref,version,content:{purpose,name:ref,language:c.language,code:c.code,inputSchema:c.inputSchema??{type:"object"},outputSchema:c.outputSchema??{type:"object"}}});refresh();setStatus("固定版本已发布，可在函数目录选择。发布新版本不会修改旧版本。");}catch(reason){setStatus(workflowErrorMessage(reason));}finally{setBusy(false);}};
 return <>{part !== "rules" ? <><label>函数实现<select aria-label="函数实现" value={String(c.implementation)} onChange={e=>{const implementation=e.target.value;onChange({config:implementation==="registered"?{implementation,functionRef:"",functionVersion:1,...(c.authoring?{authoring:c.authoring}:{})}:{implementation,language:"python",code:'def process(input, context):\n    return {"value": input.get("value", 0)}',...(c.authoring?{authoring:c.authoring}:{})},inputs:Object.keys(node.inputs).length?node.inputs:{value:{source:"literal",value:0}}});}}><option value="code">编写函数</option><option value="registered">引用已发布函数</option></select></label>
 {c.implementation==="registered"?<label>函数与固定版本<select aria-label="函数与固定版本" value={c.functionRef ? `${c.functionRef}@${c.functionVersion}` : ""} onChange={e=>choose(e.target.value)}><option value="">选择版本</option>{data?.functions.filter(f=>(f.purpose??"node")==="node").map(f=><option key={`${f.ref}@${f.version}`} value={`${f.ref}@${f.version}`} disabled={f.disabled}>{f.name??f.ref} · {f.ref} @{f.version}{f.disabled?"（已停用）":""}</option>)}</select>{onEditFunction&&c.functionRef?<button type="button" onClick={()=>onEditFunction(String(c.functionRef),Number(c.functionVersion??1))}>编辑函数</button>:null}</label>:null}</> : null}
 {part !== "resource" && c.implementation !== "registered" ? <><label>语言<select aria-label="函数语言" value={String(c.language)} onChange={e=>{const language=e.target.value;setDrafts(current=>({...current,[String(c.language)]:String(c.code??"")}));update({language,code:drafts[language]??(language==="python"?'def process(input, context):\n    return {"value": input.get("value", 0)}':'function process(input, context) { return {value: input.value ?? 0}; }')});}}><option value="python">Python</option><option value="javascript">JavaScript</option></select></label><label>函数代码<textarea className="wf-code-input" aria-label="函数代码" spellCheck={false} value={String(c.code??"")} onChange={e=>update({code:e.target.value})}/></label><small>实现 process(input, context)，返回字段对象。「读取」传入 input，「写入」映射返回字段。Context 包含服务端身份和当前尝试次数。</small><details><summary>发布为固定版本</summary><label>发布用途<select value={purpose} onChange={e=>setPurpose(e.target.value)}><option value="node">普通节点函数</option><option value="handler">错误处理函数</option></select></label><label>发布标识<input aria-label="函数发布标识" value={ref} onChange={e=>setRef(e.target.value)} placeholder="例如 calculate_total"/></label><label>发布版本<input aria-label="函数发布版本" type="number" min={1} value={version} onChange={e=>setVersion(Number(e.target.value))}/></label><button type="button" disabled={busy||!ref||!environmentRef} onClick={()=>void publish()}>发布为固定版本</button><p role="status">{status}</p></details></> : null}
 {part !== "resource" && c.implementation !== "registered" ? <p className="wf-field-note">隔离运行：固定标准库、无网络、无宿主文件和凭据；256 MB 内存、最多30秒。依赖不在运行时安装。</p> : null}{data?.runtime.available[String(c.language)]===false?<p role="alert">当前语言的隔离镜像不可用，请先配置执行环境。</p>:null}{error?<p role="alert">{error}</p>:null}</>;
}

export function FunctionContractFields({ node, direction, onChange }: {
  node: WorkflowNodeV2; direction: "input" | "output"; onChange: (patch: Partial<WorkflowNodeV2>) => void;
}) {
  if (node.config.implementation !== "code") return null;
  const key = direction === "input" ? "inputSchema" : "outputSchema";
  return <InterfaceSchema label={direction === "input" ? "输入约束" : "返回约束"}
    schema={(node.config[key] as JsonSchema | undefined) ?? { type: "object" }}
    onChange={schema => onChange({ config: { ...node.config, [key]: schema } })}/>;
}
