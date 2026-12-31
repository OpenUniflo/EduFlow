import {submissionSummary,resultFieldLabel} from "../practice/resultPresentation";
import {useRef} from "react";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {requiredCases,resultOptions,type ResultField} from "../practice/resultContract";

import type { PracticeSettings } from "./model";

export function RunThreshold({settings,change,outputSchema=settings.outputSchema}:{
  settings:PracticeSettings;
  outputSchema?:PracticeSettings["outputSchema"];
  change(settings:PracticeSettings):void;
}) {
  // Inactive choices stay local. Only the selected contract reaches the draft writer.
  const saved=useRef(new Map<string,Pick<PracticeSettings,"minimumRuns"|"resultFields"|"includeDefinition">>());
  const cases=requiredCases(settings);
  const minimum=Math.max(settings.minimumRuns,cases.length);
  const definition=settings.submissionMode==="definition";
  const results=settings.submissionMode==="results";
  const options=resultOptions(outputSchema);
  const fields=settings.resultFields??[];
  const stale=fields.filter(f=>!settings.cases.some(c=>c.id===f.caseId) ||
    !options.some(o=>o.field===f.field && o.type===f.type));
  function update(field:ResultField,enabled:boolean){
    const keep=fields.filter(existing=>existing.caseId!==field.caseId || existing.field!==field.field);
    change({...settings,outputSchema,resultFields:enabled?[...keep,field]:keep});
  }
  return <>
    {coursePreviewEnabled && <>
      <label>提交内容
        <select aria-label="提交内容" value={settings.submissionMode??"legacy"} onChange={event=>{
          const mode=event.target.value;
          if(mode!=="proofs" && mode!=="results" && mode!=="definition" && mode!=="runs")return;
          const {includeDefinition,resultFields,minimumRuns,...base}=settings;
          saved.current.set(settings.submissionMode??"legacy",{includeDefinition,resultFields,minimumRuns});
          const previous=saved.current.get(mode);
          change({...base,submissionMode:mode,minimumRuns:previous?.minimumRuns??(mode==="runs" || mode==="proofs"?Math.max(1,minimumRuns):0),
            ...(mode==="results"?{outputSchema,resultFields:previous?.resultFields??[],includeDefinition:previous?.includeDefinition??false}:{})});
        }}>
          {!settings.submissionMode && <option value="legacy">沿用原要求（班级交作品，平台交案例结果）</option>}
          <option value="proofs">仅提交运行证明和版本摘要</option>
          <option value="definition">仅提交工作流定义</option>
          <option value="runs">提交工作流定义和运行证明，不提交结果</option>
          <option value="results">按案例提交选定结果</option>
        </select>
      </label>
      {results && <>
        <label><input type="checkbox" checked={settings.includeDefinition===true}
          onChange={event=>change({...settings,includeDefinition:event.target.checked})}/>同时提交工作流定义及固定子流程（含提示词、脚本和固定参数）</label>
        {!options.length && <p role="status">请先在工作流输出结构中声明具体字段。对象按子字段授权，不整包提交。</p>}
        {!!stale.length && <button type="button" onClick={()=>change({...settings,outputSchema,resultFields:fields.filter(f=>!stale.includes(f))})}>移除失效的结果字段（{stale.length}）</button>}
        {!!options.length && settings.cases.map((sample,index)=><fieldset key={sample.id}>
          <legend>{sample.name || "案例 "+(index+1)}</legend>
          {options.map(option=>{
            const {field,type}=option;
            const label=resultFieldLabel(option);
            const title=label.name+(label.unit?"（"+label.unit+"）":"");
            const current=fields.find(f=>f.field===field && f.caseId===sample.id && type===f.type);
            return <label key={field}>{title} · {label.type}
              <select aria-label={(sample.name||"案例 "+(index+1))+" · "+title} value={current ? current.required?"required":"optional" : "none"}
                onChange={event=>update({caseId:sample.id,field,type,required:event.target.value==="required"},event.target.value!=="none")}>
                <option value="none">不提交</option><option value="required">必交</option><option value="optional">学生选交</option>
              </select>
            </label>;
          })}
        </fieldset>)}
        {!fields.length && <p role="status">请至少为一个案例选择一个结果字段。</p>}
        <label><input type="checkbox" checked={settings.minimumRuns>0} onChange={event=>change({...settings,minimumRuns:event.target.checked?1:0})}/>
          另要求运行全部指定案例并达到最低次数</label>
      </>}
      {!definition && !settings.cases.length && <p role="status">可先保存草稿。发布前请至少添加一个有效案例。</p>}
      {settings.submissionMode && <small>{submissionSummary(settings)}</small>}
    </>}
    {!definition && (!results || settings.minimumRuns>0) && <label>最低有效运行次数
      <select aria-label="最低有效运行次数" value={settings.minimumRuns}
        onChange={event=>change({...settings,minimumRuns:Number(event.target.value)})}>
        {Array.from({length:12},(_,index)=><option key={index} value={index+1}>{index+1} 次</option>)}
      </select>
      <small role="status">实际至少 {minimum} 次 · 每个指定案例至少运行一次。{minimum>settings.minimumRuns?"已按 "+cases.length+" 个指定案例提高下限。":"次数不足时可重复运行。"}</small>
    </label>}
  </>;
}
