import {useState} from "react";
import type {WorkflowNodeV2,JsonValue} from "../domain/v2/types";
import {composeJson} from "./jsonSlots";

function paths(value:JsonValue,path:string):string[]{
  if(!value||typeof value!=="object")return [path];
  return [path,...Object.entries(value).flatMap(([k,v])=>paths(v,path+"/"+k.replace(/~/g,"~0").replace(/\//g,"~1")))];
}
export function JsonSlotEditor({node,update,disabled}:{node:WorkflowNodeV2;update(next:WorkflowNodeV2):void;disabled:boolean}){
  const [key,setKey]=useState(""),[text,setText]=useState(""),[error,fail]=useState("");
  const [field,setField]=useState(""),[path,setPath]=useState("");
  const slots=(node.config.jsonSlots??{}) as Record<string,string>;
  const dest=Object.entries(node.inputs).flatMap(([k,b])=>b.source==="literal"?paths(b.value,"/"+k.replace(/~/g,"~0").replace(/\//g,"~1")).slice(1):[]);
  function apply(next:WorkflowNodeV2){
    try{composeJson(next);update(next);fail("");return true}
    catch(e){fail(e instanceof Error?e.message:"请检查请求结构。");return false}
  }
  function save(){
    if(!key.trim()||["__proto__","constructor","prototype"].includes(key.trim()))return fail("请填写合法的参数名。");
    try{
      const value=JSON.parse(text);
      if(apply({...node,inputs:{...node.inputs,[key.trim()]:{source:"literal",value}}}))setText("");
    }catch{fail("请输入有效 JSON。")}
  }
  return <details className="wf-tool-options"><summary>嵌套 JSON 参数 · {Object.keys(slots).length} 项绑定</summary>
    <fieldset disabled={disabled} className="wf-http-trial">
    <small>在「发送哪些参数」中选择数据来源。将参数插入模板后，只会发送组装好的字段。</small>
    {Object.entries(slots).map(([k,v])=><div key={k}>{k} → {v} <button type="button" onClick={()=>{
      const next={...slots};delete next[k];update({...node,config:{...node.config,jsonSlots:next}});
    }}>移除绑定</button></div>)}
    <label>请求参数名<input placeholder="例如 input" value={key} onChange={e=>{const k=e.target.value;setKey(k);const b=node.inputs[k];setText(b?.source==="literal"?JSON.stringify(b.value,null,2):"")}}/></label>
    <label>JSON 模板<textarea rows={5} value={text} onChange={e=>setText(e.target.value)}/></label>
    <button type="button" disabled={!text.trim()} onClick={save}>应用模板</button>
    <label>引用参数<select value={field} onChange={e=>setField(e.target.value)}><option value="">选择已绑定的参数</option>{Object.keys(node.inputs).map(k=><option key={k}>{k}</option>)}</select></label>
    <label>插入位置<select value={path} onChange={e=>setPath(e.target.value)}><option value="">选择字段位置</option>{dest.map(k=><option key={k}>{k}</option>)}</select></label>
    <button type="button" disabled={!field||!path} onClick={()=>apply({...node,config:{...node.config,jsonSlots:{...slots,[field]:path}}})}>插入字段</button>
    {error&&<p role="alert">{error}</p>}
    </fieldset>
  </details>
}
