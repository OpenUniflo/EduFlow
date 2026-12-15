import { useEffect, useState } from "react";
import type { WorkflowDefinitionV2, JsonValue } from "../domain/v2/types";
import type {BrowserToolConnection} from "./browserToolTypes";
import {browserToolCredentialValues,httpChanged,httpState,sendHttp} from "./browserTools";
import {BrowserToolConnectionError} from "./browserToolConnectionError";
export function HttpBadge({owner,item}:{owner:string;item:BrowserToolConnection}){
  const [,tick]=useState(0);
  useEffect(()=>{const refresh=()=>tick(n=>n+1);window.addEventListener(httpChanged,refresh);return ()=>window.removeEventListener(httpChanged,refresh)},[]);
  const state=httpState(owner,item);
  return <span data-state={state} className="wf-http-badge">{state}</span>;
}

export function HttpTrial({owner,item,definition}:{owner:string;item:BrowserToolConnection;definition?:WorkflowDefinitionV2}){
  const node=definition?.nodes.find(n=>n.config.toolRef===item.tools[0]?.ref);
  const upload=Object.keys(Object(node?.config.fileModes??{}))[0];
  const [mode,choose]=useState(item.method==="GET"?"查询参数":upload?"上传文件":"JSON");
  const [field,setField]=useState(upload||"file");
  const [file,select]=useState<File>();
  const [text,change]=useState(()=>JSON.stringify(Object.fromEntries(Object.entries(node?.inputs??{}).filter(([k,b])=>b.source==="literal"&&k!==upload)
    .map(([k,b])=>[k,b.source==="literal"?b.value:""])),null,2));
  const [error,fail]=useState(""),[result,show]=useState(""),[busy,loading]=useState(false);
  async function send(){
    if(busy)return;
    fail("");show("");loading(true);
    try{
      if(httpState(owner,item)==="待配置")throw Error("请先在本机配置认证信息或完整地址。");
      const input:Record<string,JsonValue>=JSON.parse(text||"{}");
      if(!input||Array.isArray(input)||typeof input!=="object")throw Error("请输入 JSON 对象。");
      const pairs=Object.entries(input).map(([k,v])=>[k,typeof v==="string"?v:JSON.stringify(v)]);
      let body:FormData|URLSearchParams|undefined;
      if(mode==="表单")body=new URLSearchParams(pairs);
      if(mode==="上传文件"){
        if(!file||!field.trim())throw Error("请选择测试文件并填写参数名。");
        if(file.size>20*1024*1024||item.transport!=="direct")throw Error("请使用网页直连，文件不能超过 20 MB。");
        body=new FormData();for(const [k,v] of pairs)body.append(k,v);
        body.set(field.trim(),file);
      }
      const start=performance.now();
      const r=await sendHttp(owner,item,input,AbortSignal.timeout(120000),body);
      let preview=JSON.stringify(r.result,(k,v)=>/token|secret|authorization|api[_-]?key|password/i.test(k)?"•••":v,2);
      for(const s of browserToolCredentialValues(owner))if(s)preview=preview.split(s).join("•••");
      show("请求成功 · HTTP "+r.status+" · "+Math.round(performance.now()-start)+" ms\n"+preview.slice(0,2400));
    }catch(e){
      fail(e instanceof SyntaxError?"请检查 JSON 格式或服务返回内容。":e instanceof BrowserToolConnectionError&&e.kind==="unauthorized"?"认证失败，请重新填写 API Key 后重试。":e instanceof Error?e.message:"请求失败，请检查连接。");
    }finally{loading(false)}
  }
  return <form className="wf-browser-connection-detail wf-http-trial" onSubmit={e=>{e.preventDefault();void send()}}>
    <strong>测试 {item.method} 请求</strong>
    {item.method!=="GET"&&<label>请求内容<select value={mode} onChange={e=>choose(e.target.value)}><option>JSON</option><option>表单</option><option>上传文件</option></select></label>}
    {mode==="上传文件"&&<><label>文件参数名<input value={field} onChange={e=>setField(e.target.value)}/></label>
      <label>测试文件<input type="file" onChange={e=>select(e.target.files?.[0])}/></label></>}
    <label>{mode==="JSON"?"请求体":"参数"}（JSON 对象）<textarea rows={5} spellCheck={false} value={text} onChange={e=>change(e.target.value)}/></label>
    <small>仅发送本次填写的内容至 {new URL(item.url).host}。{item.method!=="GET"?"可能写入外部服务或产生费用。":""}请勿在参数中填写密钥。</small>
    {error&&<div role="alert">{error}</div>}{result&&<pre role="status">{result}</pre>}
    <div><button type="submit" className="primary" disabled={busy}>{busy?"测试中…":item.method==="GET"?"发送测试请求":"确认并发送测试请求"}</button></div>
  </form>
}
