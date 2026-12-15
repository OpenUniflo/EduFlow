import type { JsonValue, WorkflowNodeV2 } from "../domain/v2/types";

type Fields=Record<string,JsonValue>;
const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
function slots(node:WorkflowNodeV2){
  const value=node.config.jsonSlots;
  if(value===undefined)return {};
  if(!value||typeof value!=="object"||Array.isArray(value)||node.type!=="core.tool")throw Error("请求体字段配置无效。");
  return value;
}
export function requestKeys(node:WorkflowNodeV2){
  const fields=slots(node);
  return Object.keys(node.inputs).filter(name=>!own(fields,name));
}
export function composeJson(node:WorkflowNodeV2,values?:Fields){
  const fields=slots(node);
  if(!Object.keys(fields).length)return values??{};
  const body:Fields=Object.create(null);
  for(const key of requestKeys(node)){
    const binding=node.inputs[key];
    body[key]=values?values[key]:binding.source==="literal"?binding.value:null;
  }
  const used:string[]=[];
  for(const [key,path] of Object.entries(fields)){
    if(!own(node.inputs,key)||typeof path!=="string"||!path.startsWith("/")||/~(?![01])/.test(path)||
      used.some(p=>p===path||p.startsWith(path+"/")||path.startsWith(p+"/")))throw Error("请检查重复或缺失的请求字段。");
    used.push(path);
    const parts=path.slice(1).split("/").map(p=>p.replace(/~1/g,"/").replace(/~0/g,"~"));
    const top=parts.shift()!;
    if(!parts.length||!own(body,top)||node.inputs[top].source!=="literal")throw Error("请先为请求参数设置 JSON 模板。");
    if(!used.slice(0,-1).some(p=>p.split("/")[1]===path.split("/")[1]))body[top]=structuredClone(body[top]);
    let dest=body[top];
    for(const [i,part] of parts.entries()){
      if(!dest||typeof dest!=="object"||!own(dest,part)||["__proto__","prototype","constructor"].includes(part)||
        (Array.isArray(dest)&&! /^(0|[1-9]\d*)$/.test(part)))throw Error("请求体中找不到 "+path+"，请重新绑定字段。");
      const obj=dest as Fields;
      if(i===parts.length-1){
        if(values&&(!own(values,key)||values[key]===undefined))throw Error("缺少请求字段 "+key);
        obj[part]=values?values[key]:null;
      }else dest=obj[part];
    }
  }
  return body;
}
