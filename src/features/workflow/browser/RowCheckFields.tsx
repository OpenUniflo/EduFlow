import type {WorkflowNodeV2} from "../domain/v2/types";
import {structuredOutputFields} from "../domain/v2/outputStructure";

export function RowCheckFields({node,update,disabled}:{node:WorkflowNodeV2;update(config:WorkflowNodeV2["config"]):void;disabled:boolean}){
  const lists=structuredOutputFields(node).filter(f=>f.type==="array").map(f=>f.name);
  const inputs=Object.keys(node.inputs);
  const params=node.config.modelParameters as WorkflowNodeV2["config"]|undefined;
  const check=params?.rowCheck as Record<string,string>|undefined;
  if(!lists.length&&!check)return null;
  function set(values?:Record<string,string>){
    const config={...params};
    if(values)config.rowCheck={...check,...values};
    else delete config.rowCheck;
    update({...node.config,modelParameters:config});
  }
  return <details className="wf-tool-options">
    <summary>逐行核对 · {check?"按「"+check.key+"」匹配":"可选"}</summary>
    <fieldset className="wf-http-trial" disabled={disabled}>
      <label><input type="checkbox" checked={!!check} onChange={e=>set(e.target.checked?{source:inputs[0]??"",field:"",target:lists[0]??"",key:""}:undefined)}/>按唯一标识核对并恢复原顺序</label>
      {check&&<>
        <label>输入参数<select value={check.source} onChange={e=>set({source:e.target.value})}>{inputs.map(k=><option key={k}>{k}</option>)}</select></label>
        <label>列表字段（输入本身是列表时留空）<input value={check.field} onChange={e=>set({field:e.target.value})}/></label>
        <label>输出列表<select value={check.target} onChange={e=>set({target:e.target.value})}>{lists.map(k=><option key={k}>{k}</option>)}</select></label>
        <label>输入输出共有的唯一标识<input value={check.key} onChange={e=>set({key:e.target.value})}/></label>
        <label>每行必填字段（可选，逗号分隔）<input value={check.required??""} onChange={e=>set({required:e.target.value})}/></label>
        <small>仅限不调用工具的模型。缺项、重复或格式错误时，本批最多重新生成一次。</small>
      </>}
    </fieldset>
  </details>
}
