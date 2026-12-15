import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bot, Check, ChevronRight, CircleAlert, Download, FileUp, Plug, ShieldCheck, Workflow } from "lucide-react";
import { useAuth } from "@/features/auth/AuthContext";
import { containsBrowserRunSecret } from "../../browser/browserRunInput";
import { BrowserModelProviders } from "../../browser/BrowserModelProviders";
import { BrowserToolResources } from "../../browser/BrowserToolResources";
import type { BrowserWorkflowApi } from "../../browser/BrowserWorkflowApi";
import { bindPackage, maxPackageBytes, packageDocuments, packageNeeds, packageVariables, packOptions, readPackage, type PackChoice, type WorkflowPackage, type PackNeed } from "../../domain/v2/workflowPackage";
import type { JsonValue, WorkflowDocumentV2, WorkflowEnvironment, WorkflowTool } from "../../domain/v2/types";
import { WorkflowDialog } from "./WorkflowDialog";
import "./workflowTransfer.css";

export type TransferRequest = {mode:"import";open:(id:string)=>void}
 | {mode:"export";pack:WorkflowPackage;version:string}
 | {mode:"configure";focusRef?:string;pack:WorkflowPackage;save:(doc:WorkflowDocumentV2)=>void;resources?:()=>void;trial?:(pack:WorkflowPackage)=>void;complete?:boolean};
type Choices=Record<string,PackChoice|undefined>;
type Draft={pack?:WorkflowPackage;choices?:Choices;step?:number;review?:boolean;editing?:string};
type Catalog={env?:WorkflowEnvironment;tools:WorkflowTool[];variables:string[]};
const message=(e:unknown)=>e instanceof Error?e.message:"操作失败，请检查文件后重试。";
const attachmentModel=(n:PackNeed)=>n.kind==="model"&&n.uses.some(u=>!!u.node.inputs.attachments);
const resourceName=(n:PackNeed)=>{
  const hint=n.uses[0].hint;
  return hint?.kind==="http"&&hint.name==="HTTP 接口"?n.uses[0].node.label:hint?.name;
};
const label=(n:PackNeed)=>n.kind==="model"?(attachmentModel(n)?"多模态模型 · 读取原件":"大语言模型"):resourceName(n)||"接口或工具";
const matches=(a:PackChoice,b?:PackChoice)=>a.ref===b?.ref&&a.model===b.model&&a.digest===b.digest;
const storageKey=(owner:string,where:string)=>"ef-transfer:"+owner+":"+where;
export function resumeImport(owner:string){
  try{return !!sessionStorage.getItem(storageKey(owner,"import"))}catch{return false}
}
function restore(key:string):Draft{
  try{
    const data=JSON.parse(sessionStorage.getItem(key)??"null");
    if(!data||Date.now()-data.at>3600000){sessionStorage.removeItem(key);return {}}
    if(data.pack){data.pack=readPackage(JSON.stringify(data.pack));if(containsBrowserRunSecret(data.pack))return {}}
    return data;
  }catch{return {}}
}
function trail(doc:WorkflowDocumentV2){
  const graph=doc.definition;
  const path:string[]=[];
  let id=graph.entryNodeId;
  const seen=new Set<string>();
  while(id&&!seen.has(id)&&path.length<8){
    seen.add(id);
    const n=graph.nodes.find(x=>x.id===id);
    if(!n)break;
    path.push(n.label);
    const next=graph.transitions.filter(t=>t.from===id);
    if(next.length>1){path.push(next.length+" 条分支");break}
    id=next[0]?.to;
  }
  return path;
}

export function WorkflowTransfer({api,request,close}:{api:BrowserWorkflowApi;request:TransferRequest;close:()=>void}){
  const owner=useAuth().session?.userId??"";
  const exporting=request.mode==="export", configuring=request.mode==="configure";
  const trial=!!(configuring && request.trial);
  const key=storageKey(owner,request.mode==="configure"?(request.trial?"trial:":"")+request.pack.root.definition.workflowId+"@"+request.pack.root.definition.revision:request.mode);
  const [draft]=useState(()=>exporting||trial?{} as Draft:restore(key));
  const [pack,setPack]=useState(request.mode==="import"?draft.pack:request.pack);
  const [step,setStep]=useState(configuring?2:draft.pack?draft.step??1:1);
  const [review,setReview]=useState(!!draft.review);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [editing,edit]=useState(request.mode==="configure"&&request.focusRef?"":draft.editing??"");
  const focus=useRef(request.mode==="configure"?request.focusRef:undefined);
  const [choices,choose]=useState<Choices>(draft.choices??{});
  const [catalog,load]=useState<Catalog>({tools:[],variables:[]});
  const [values,setValues]=useState<Record<string,string>>({});
  const [include,setInclude]=useState(true);
  const [kind,setKind]=useState<"mcp"|"http">("mcp");
  const [market,setMarket]=useState<Record<string,string>>({});
  const lock=useRef(false);
  const docs=pack?packageDocuments(pack):[];
  const needs=pack?packageNeeds(pack):[];
  if(request.mode==="configure"&&request.focusRef)needs.sort((a,b)=>Number(b.key===request.focusRef)-Number(a.key===request.focusRef));
  const variables=pack?packageVariables(pack):[];
  const missing=variables.filter(k=>!catalog.variables.includes(k));
  const nodes=docs.flatMap(doc=>doc.definition.nodes);
  const active=needs.find(n=>n.key===editing);
  const hint=active?.uses[0].hint;
  const currentKind=hint?.kind??kind;
  const writing=needs.some(n=>n.kind==="tool"&&n.uses.some(u=>!u.hint?.readOnly||u.hint.destructive));
  const mustCheck=exporting||(!configuring&&(needs.length>0||variables.length>0||nodes.some(n=>["core.function","core.memory","core.tool_dispatch"].includes(n.type))));
  const addresses=[...new Set(docs.flatMap(d=>d.resourceHints?.flatMap(h=>h.url?[h.url]:[])??[]))];
  const filtered=pack&&!include?{...pack,root:omitUrls(pack.root),children:pack.children.map(omitUrls)}:pack;
  const valid=needs.flatMap(n=>{const selected=packOptions(n,catalog.env,catalog.tools).find(o=>matches(o,choices[n.key]));return selected?[[n.key,selected] as const]:[]});
  const pending=needs.length-valid.length+missing.filter(k=>!values[k]?.trim()).length;
  const count=needs.length+variables.length;
  const body=useRef<HTMLDivElement>(null);
  function dismiss(){lock.current=true;try{sessionStorage.removeItem(key)}catch{/* unavailable */}close()}
  useEffect(()=>{
    if(exporting||trial||!pack||!owner||lock.current)return;
    try{sessionStorage.setItem(key,JSON.stringify({at:Date.now(),pack:configuring?undefined:pack,step,editing,review,choices}))}
    catch{setError("浏览器无法暂存这份工作流。刷新前请先导入为作品。")}
  },[pack,owner,key,step,editing,review,choices,configuring,exporting,trial]);
  useEffect(()=>{body.current?.scrollTo(0,0)},[step,editing,pack]);
  async function refresh(added?:string){
    if(!pack||exporting)return;
    setLoading(true);
    try{
      const [env,tools,model,config]=await Promise.all([api.environments(),api.tools(),api.modelDefault(),api.configuration()]);
      const cat={env:env.items[0],tools:tools.items,variables:config.variables.map(v=>v.key)};
      load(cat);
      if(focus.current){
        const target=needs.find(n=>n.key===focus.current);
        if(target&&!packOptions(target,cat.env,cat.tools).length)edit(target.key);
        focus.current=undefined;
      }
      choose(old=>{
        const next={...old};
        for(const need of needs){
          const options=packOptions(need,cat.env,cat.tools);
          const prior=next[need.key];
          const created=need.key===added?options.find(o=>!catalog.tools.some(t=>t.ref===o.ref)&&!catalog.env?.providers.some(p=>p.ref===o.ref)):undefined;
          if(created)next[need.key]=created;
          else if(prior)next[need.key]=options.find(o=>matches(o,prior));
          else if(!(need.key in old)){
            if(trial) {
              const one=options.length===1?options[0]:undefined;
              if(need.kind==="model") next[need.key]=attachmentModel(need)?undefined:one;
              else if(one && need.uses.every(u=>u.hint?.url && !u.hint.destructive &&
                u.hint.auth===cat.tools.find(t=>t.ref===one.ref)?.portable?.auth))next[need.key]=one;
            } else if(need.kind==="model")next[need.key]=attachmentModel(need)?undefined:options.find(o=>o.ref===model?.providerRef&&o.model===model.modelRef)??(options.length===1?options[0]:undefined);
            else if(options.length===1&&need.uses.every(u=>u.hint?.readOnly&&u.hint.url&&!u.hint.destructive))next[need.key]=options[0];
          }
        }
        return next;
      });
      if(added&&active&&!packOptions(active,cat.env,cat.tools).length)setError("已保存连接，但工具名、参数、地址或权限不匹配。请核对所需工具。");
    }catch(e){setError(message(e))}finally{setLoading(false)}
  }
  useEffect(()=>{void refresh()},[pack]);
  useEffect(()=>{
    if(!hint?.url||hint.kind!=="mcp")return;
    let live=true;const url=hint.url;
    void api.mcpMarket({category:"recommended",limit:120}).then(r=>{
      const item=r.items.find(i=>i.url===url);
      if(live&&item)setMarket(m=>({...m,[url]:item.title}));
    }).catch(()=>undefined);
    return ()=>{live=false};
  },[api,hint?.url]);
  async function select(file:File){
    setError("");setPack(undefined);setReview(false);choose({});setValues({});setBusy(true);
    try{
      sessionStorage.removeItem(key);
      if(file.size>maxPackageBytes)throw Error("请选择不超过 8 MB 的工作流文件。");
      const incoming=readPackage(await file.text());
      if(containsBrowserRunSecret(incoming as unknown as JsonValue))throw Error("文件可能含有敏感信息，请作者检查后重新导出。");
      setPack(incoming);
    }catch(e){setError(message(e))}finally{setBusy(false)}
  }
  async function apply(run=false){
    if(!pack||lock.current)return;
    lock.current=true;setBusy(true);setError("");
    try{
      if(await api.currentOwner()!==owner)throw Error("账号已切换，请重新打开。");
      if(request.mode==="export"){
        const a=document.createElement("a");
        a.href=URL.createObjectURL(new Blob([JSON.stringify(filtered)],{type:"application/json"}));
        a.download=pack.root.definition.name.replace(/[\\/:*?"<>|]/g,"_").slice(0,90)+".eflow.json";
        document.body.append(a);a.click();a.remove();
        window.setTimeout(()=>URL.revokeObjectURL(a.href),3000);
        dismiss();return;
      }
      const selected=Object.fromEntries(valid);
      const additions=missing.filter(k=>values[k]?.trim()).map(k=>({key:k,value:values[k].trim(),overrides:{}}));
      if(additions.length)await api.addPackageVariables(additions);
      if(request.mode==="import"){
        const id=await api.importPackage(pack,selected);
        if(run)sessionStorage.setItem(storageKey(owner,"start"),id);
        dismiss();request.open(id);
      }else if(request.trial){
        const [env,tools]=await Promise.all([api.environments(),api.tools()]);
        request.trial(bindPackage(pack,selected,env.items[0],tools.items));
        dismiss();
      }else{
        const updated=await api.configurePackage(pack.root,selected);
        request.save(updated);dismiss();
      }
    }catch(e){setError(message(e));lock.current=false;setBusy(false)}
  }
  const title=exporting?"导出给同学":configuring&&request.trial?"试运行资源":configuring?"配置我的资源":"导入工作流";
  return <WorkflowDialog className="wf-transfer" title={title} error={error} onClose={()=>{if(!busy)dismiss()}}>
    {!exporting&&!configuring&&<ol className="wt-steps">{["查看工作流","连接资源","开始使用"].map((s,i)=><li key={s} aria-current={step===i+1?"step":undefined}><span>{step>i+1?<Check size={13}/>:i+1}</span>{s}</li>)}</ol>}
    <div ref={body} className="wt-content" key={step+":"+editing}>
      {request.mode==="import"&&step===1&&<label className={"wt-file"+(pack?" picked":"")}><FileUp size={20}/>{pack?"重新选择文件":"选择工作流包或旧版 JSON"}<input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void select(file)}}/></label>}
      {!pack&&<p>选择同学分享的 .eflow.json 文件，先在本机预览。导入会创建独立副本，不会覆盖你的作品。</p>}
      {pack&&!active&&<>
        <div className="wt-summary"><Workflow size={21}/><div><strong>{pack.root.definition.name}</strong><p>{request.mode==="export"?request.version+" · ":""}{nodes.length} 个节点 · {docs.length-1} 个子流程 · {count} 项资源</p></div></div>
        {step===1&&<>
          {pack.root.definition.description&&<p>{pack.root.definition.description}</p>}
          <div className="wt-trail">{trail(pack.root).map((s,i)=><span key={i}>{i>0&&<ChevronRight size={13}/>}{s}</span>)}</div>
          <h4>运行需要</h4>
          {Object.entries(pack.root.definition.inputSchema.properties??{}).map(([k,v])=><p key={k}>{String((v as {title?:string})?.title||k)} · 运行时提供</p>)}
          {needs.map(n=><p key={n.key}>{label(n)} · {n.uses.map(u=>u.node.label).join("、")} {n.uses[0].hint?.kind==="mcp"?" · MCP":""}</p>)}
          {variables.length>0&&<p>普通变量 · {variables.join("、")}</p>}
          {!count&&<p>无需额外连接</p>}
          {exporting&&<p><ShieldCheck size={16}/> 保留布局、提示词和映射，不包含运行文件、连接密钥和作业关系。</p>}
          {exporting&&addresses.length>0&&<label className="wt-check"><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/>随包分享以下公开服务地址，请确认允许公开</label>}
          {include&&addresses.map(a=><small key={a}>{a}</small>)}
          {needs.length>0&&<p className="wt-risk"><CircleAlert size={15}/> 运行时会向所选服务发送数据。{writing?"工具可能写入外部数据，请核对权限。":needs.some(n=>n.kind==="tool")?"工具声明只读，连接时会再次核对。":"模型调用可能消耗额度。"}</p>}
          {nodes.filter(n=>n.type==="core.function").map((n,i)=><details key={i}><summary>检查 JavaScript 函数 · {n.label}</summary><pre>{String(n.config.code)}</pre></details>)}
          {nodes.some(n=>n.type==="core.memory")&&<p>包含长期记忆操作，请核对读写范围。</p>}
          <details><summary>查看全部步骤、提示词和固定内容</summary><pre>{JSON.stringify(filtered,null,2)}</pre></details>
          {mustCheck&&<label className="wt-check"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>{exporting?"我已核对地址、提示词、代码和固定内容，确认可以分享。":"我已核对工作流内容和涉及的外部操作。"}</label>}
        </>}
        {step===2&&<>
          <h4 aria-live="polite">{loading?"正在查找可用资源…":count-pending+" / "+count+" 项已就绪"}</h4>
          {needs.map(n=>{
            const h=n.uses[0].hint;
            const options=packOptions(n,catalog.env,catalog.tools);
            const index=options.findIndex(o=>matches(o,choices[n.key]));
            const Icon=n.kind==="model"?Bot:Plug;
            return <div key={n.key} className="wt-choice">
              <div className="wt-line"><Icon size={18}/><strong>{label(n)}</strong><small>{index<0?"待配置":"✓ 已选择"}</small></div>
              <p>用于{n.uses.map(u=>u.parent+" › "+u.node.label).join("、")}</p>
              {attachmentModel(n)&&<small>请选择支持{n.uses.some(u=>u.node.config.attachmentCapability==="documents")?"图片和 PDF":"所用附件格式"}的模型。运行时会向该服务发送原文件。</small>}
              {h&&<small>{h.kind==="mcp"?"MCP":h.method} · {h.url?new URL(h.url).host+new URL(h.url).pathname:"需自行提供服务地址"} · {h.readOnly&&!h.destructive?"只读":"可能写入"} · {h.auth==="none"?"无需登录":"需要授权"}</small>}
              <select disabled={loading} aria-label={label(n)} value={index} onChange={e=>choose({...choices,[n.key]:options[Number(e.target.value)]})}>
                <option value="-1">{options.length?"稍后配置":"暂无兼容资源"}</option>
                {options.map((o,i)=><option key={i} value={i}>{o.label}</option>)}
              </select>
              <button type="button" disabled={loading} onClick={()=>{setError("");edit(n.key)}}>{n.kind==="model"?"＋ 添加模型":index>=0?"＋ 添加其他连接":h?"连接 "+h.name:"＋ 添加 MCP 或 API"}</button>
            </div>
          })}
          {variables.map(k=>missing.includes(k)?<label key={k} className="wt-choice">本机普通变量 · {k}<input placeholder="请勿填写密码或密钥" value={values[k]??""} onChange={e=>setValues({...values,[k]:e.target.value})}/></label>:<p key={k}>{k} · 已配置</p>)}
          {pending>0&&<p>{configuring&&request.complete?"请先补齐以上资源。":"可以先保存，稍后从画布继续配置。"}</p>}
        </>}
        {step===3&&<><div className="wt-ready"><Check size={20}/>已选好运行所需的资源</div>
          {valid.map(([id,option])=><p key={id}>{option.label}</p>)}
          <p>将创建一份独立作品。点击「准备运行」后填写本次输入，确认后才会执行。</p></>}
      </>}
      {active&&<><h4>{label(active)} · {active.uses.map(u=>u.node.label).join("、")}</h4>
        {active.kind==="model"?<BrowserModelProviders guided onClose={()=>edit("")} onChanged={()=>{edit("");void refresh(active.key)}}/>:<>
          {!hint?.url&&<p className="wt-risk">原工作流未分享服务地址。请向作者确认服务和接口地址，或返回选择自己的兼容连接。</p>}
          {!hint&&<label>连接类型<select value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="mcp">MCP 服务</option><option value="http">HTTP 接口</option></select></label>}
          {hint&&<p>{hint.url&&market[hint.url]?market[hint.url]+" · 市场服务":"请核对服务地址，确认可信后再连接。"} 需要 {hint.operation}</p>}
          <BrowserToolResources key={currentKind} kind={currentKind} guided={{draft:{kind:currentKind,method:hint?.method??"GET",title:resourceName(active)??"",url:hint?.url??"",auth:hint?.auth??"none",transport:"direct"},operation:hint?.operation,cancel:()=>edit("")}} onChanged={()=>{edit("");void refresh(active.key)}}/>
        </>}
      </>}
    </div>
    <footer>
      <button type="button" disabled={busy} onClick={()=>{setError("");if(active)edit("");else if(step>1&&!configuring)setStep(count?step-1:1);else dismiss()}}>{active?"返回资源列表":step>1&&!configuring?"上一步":"取消"}</button>
      {!active&&pack&&<>
        {!exporting&&!configuring&&step===2&&pending>0&&<button type="button" disabled={busy||loading} onClick={()=>void apply()}>稍后配置</button>}
        {step===3&&<button type="button" disabled={busy} onClick={()=>void apply()}>查看画布</button>}
        <button className="primary" type="button" disabled={busy||(step===1&&mustCheck&&!review)||(step===2&&loading)||(configuring&&!!request.complete&&pending>0)||(configuring&&!valid.length&&!Object.values(values).some(v=>v.trim()))||(step===2&&!configuring&&pending>0)} onClick={()=>{
          if(exporting||configuring||step===3)void apply(step===3);
          else setStep(step===1&&count?2:3)
        }}>{exporting?<Download size={16}/>:<ArrowRight size={16}/>}{busy?"处理中…":exporting?"导出工作流包":trial?"使用所选资源":configuring?"保存配置":step===3?"准备运行":"下一步"}</button>
      </>}
    </footer>
  </WorkflowDialog>;
}
function omitUrls(doc:WorkflowDocumentV2){
  return {...doc,resourceHints:doc.resourceHints?.map(({url:_,...hint})=>hint)};
}
