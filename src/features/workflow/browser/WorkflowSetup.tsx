import {useState,useEffect} from "react";
import {WorkflowDialog} from "../editor/v2/WorkflowDialog";
import type {WorkflowDefinitionV2} from "../domain/v2/types";
import type {BrowserToolConnection} from "./browserToolTypes";
import {browserToolConnections,configureHttp,connectionVersion,httpChanged,httpState} from "./browserTools";
import {hoppscotchStatus} from "./browserWorkflowTransport";
import {mcpStatus} from "./mcpVerification";

export function useWorkflowSetup(account:string,enabled:boolean,dependency:unknown){
  const [items,setItems]=useState<BrowserToolConnection[]>([]);
  useEffect(()=>{
    if(!enabled||!account)return;
    let active=true;
    function refresh(){void browserToolConnections(account).then(rows=>{if(active)setItems(rows)}).catch(()=>{if(active)setItems([])})}
    refresh();
    window.addEventListener(httpChanged,refresh);
    return ()=>{active=false;window.removeEventListener(httpChanged,refresh)};
  },[enabled,account,dependency]);
  return items;
}
export function neededConnections(account:string,items:BrowserToolConnection[],definitions:WorkflowDefinitionV2[]){
  const refs=new Set(definitions.flatMap(d=>d.nodes.flatMap(n=>[n.config.toolRef,...Array.isArray(n.config.allowedToolRefs)?n.config.allowedToolRefs:[]])));
  return items.filter(c=>c.tools.some(t=>refs.has(t.ref))).map(item=>{
    const tools = item.tools.filter(tool => refs.has(tool.ref));
    const state = item.kind === "http" ? httpState(account,item) : mcpStatus(account,item).state;
    return {item, tools, state};
  });
}

export function WorkflowSetup({account,rows,close,edit,models=[],selectModel}:{account:string;
  models?: {id:string; label:string}[]; selectModel?:(id:string)=>void;rows:ReturnType<typeof neededConnections>;close():void;edit(c:BrowserToolConnection):void}){
  const [values,set]=useState<Record<string,string>>({});
  const [error,report]=useState("");
  const inline=(c:BrowserToolConnection)=>c.kind==="http"&&["header","bearer"].includes(c.auth)&&!c.requiresLocalUrl;
  function save(){
    try{
      const fields=rows.filter(r=>inline(r.item)&&r.state==="待配置");
      if(fields.some(r=>!values[connectionVersion(r.item)]?.trim()))throw Error("请补齐各接口所需的密钥。");
      for(const {item} of rows){
        const value=values[connectionVersion(item)]?.trim();
        if(inline(item)&&value)configureHttp(account,item,value);
      }
      close();
    }catch(e){report(e instanceof Error?e.message:"请检查配置。")}
  }
  return <WorkflowDialog title="配置工作流资源" className="wf-browser-sync-dialog" error={error} onClose={close}>
    <p>密钥仅在本页当前会话使用，刷新后需重新填写。待验证的接口可随首次运行验证。</p>
    {models.map(model => <section key={model.id} className="wf-outbound">
      <strong>AI 模型 · {model.label}</strong>
      <p>未选择模型或原连接在当前浏览器不可用。请选择已有模型或添加连接。</p>
      <button type="button" onClick={() => {
        if (Object.values(values).some(value => value.trim())) {
          report("请先保存已填写的接口密钥。"); return;
        }
        selectModel?.(model.id);
      }}>去选择模型</button>
    </section>)}
    {rows.filter(r=>r.state==="待配置"||r.state==="不可用").map(({item,state,tools})=><section key={connectionVersion(item)} className="wf-outbound">
      <strong>{item.title}　<span className="wf-http-badge" data-state={state}>{state}</span></strong>
      <p>使用工具 · {tools.map(tool => tool.name).join("、")}</p>
      <small>{new URL(item.url).host} · {item.kind==="mcp"?"MCP":item.method}</small>
      <p>{item.transport==="hoppscotch" && hoppscotchStatus()!=="ready"
        ? "请先启用 Hoppscotch 扩展，允许当前站点访问后刷新页面。"
        : inline(item) ? "请在本机填写此接口的密钥。" : "请在当前浏览器验证此连接和所用工具。"}</p>
      {inline(item)&&state!=="可用"&&<label>API Key<input type="password" autoComplete="off" aria-label={item.title+" API Key"} value={values[connectionVersion(item)]??""} onChange={e=>set({...values,[connectionVersion(item)]:e.target.value})}/></label>}
      {!inline(item)&&<button type="button" onClick={()=>{
        if(rows.some(r=>inline(r.item)&&values[connectionVersion(r.item)]?.trim())){
          report("请先保存已填的密钥，再验证其他连接。");return;
        }
        edit(item);
      }}>去验证</button>}
    </section>)}
    <div className="wf-dialog-actions"><button onClick={close}>关闭窗口</button>
      {rows.some(r=>inline(r.item)&&["待配置","不可用"].includes(r.state))&&<button className="primary" onClick={save}>保存并检查</button>}</div>
  </WorkflowDialog>
}
