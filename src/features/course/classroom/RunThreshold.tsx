import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {resultOptions,type ResultField} from "../practice/resultContract";
import {classroomSubmissionLabel} from "./labels";
import type { PracticeSettings } from "./model";

export function RunThreshold({settings,change,outputSchema=settings.outputSchema}:{
  settings:PracticeSettings;
  outputSchema?:PracticeSettings["outputSchema"];
  change(settings:PracticeSettings):void;
}) {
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
          const {includeDefinition:_,resultFields:__,...base}=settings;
          change({...base,submissionMode:mode,minimumRuns:mode==="runs" || mode==="proofs"?Math.max(1,settings.minimumRuns):0,
            ...(mode==="results"?{outputSchema,resultFields:[],includeDefinition:false}:{})});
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
          {options.map(({field,type})=>{
            const current=fields.find(f=>f.field===field && f.caseId===sample.id && type===f.type);
            return <label key={field}>{field} · {type}
              <select aria-label={(sample.name||"案例 "+(index+1))+" · "+field} value={current ? current.required?"required":"optional" : "none"}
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
      {settings.submissionMode && <small>{classroomSubmissionLabel(settings)}</small>}
    </>}
    {!definition && (!results || settings.minimumRuns>0) && <label>最低有效运行次数
      <select aria-label="最低有效运行次数" value={settings.minimumRuns}
        onChange={event=>change({...settings,minimumRuns:Number(event.target.value)})}>
        {Array.from({length:12},(_,index)=><option key={index} value={index+1}>{index+1} 次</option>)}
      </select>
      <small>每个指定案例至少运行一次。次数不足时可重复运行。</small>
    </label>}
  </>;
}
