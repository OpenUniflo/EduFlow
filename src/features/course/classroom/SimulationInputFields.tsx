import type {PracticeTask} from "./model";
import type {simulateCourse} from "./courseSimulation";
import {inputExamples,inputConfirmation,type InputAssumptions,type ExampleInput} from "./simulationInputs";

type Decisions=ReturnType<ReturnType<typeof simulateCourse>["eligibility"]>["inputChecks"];

export function SimulationInputFields({task,checks,inputs,change}:{
  task:PracticeTask;checks:Decisions;inputs?:InputAssumptions;change(inputs:InputAssumptions):void;
}){
  if(!checks.length)return null;
  const previous=inputs?.[task.id];
  return <section>
    <p>只使用虚构示例，不粘贴真实作品或私密内容。模拟值仅在本次预览中使用。</p>
    {checks.map(({link,sources,reason})=>{
      const sample=previous?.[link.input];
      const choice:ExampleInput=typeof sample==="string"?{state:sample}:sample??{state:"missing"};
      const selecting=choice.state==="valid" || choice.state==="provided";
      const self=sources.find(origin=>origin.self);
      const options=sources.filter(origin=>origin.self===(choice.state==="provided"));
      const selected=options.find(origin=>origin.key===choice.origin);
      const set=(value:ExampleInput)=>change({...inputs,[task.id]:{...previous,[link.input]:value}});
      const revise=(field:Partial<ExampleInput>)=>set({...choice,...field,confirmation:undefined});
      return <fieldset key={link.input}>
        <legend>{link.input} · {link.required?"必需":"可选"}</legend>
        <label>模拟输入状态<select value={choice.state} onChange={e=>{
          const state=e.target.value as ExampleInput["state"];
          set({state,...(state==="provided"?{origin:self?.key,version:1}:{})});
        }}>
          {Object.entries(inputExamples).filter(([id])=>id!=="provided" || !!self)
            .map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
        {selecting && <>{choice.state==="valid" && <label>来源<select value={choice.origin??""}
          onChange={e=>set({state:choice.state,origin:e.target.value,version:1})}>
          <option value="">请选择可用来源</option>
          {options.map(origin=><option key={origin.key} value={origin.key}>{origin.title}</option>)}
        </select></label>}
        {selected && <>
          <label>模拟版本<input type="number" min={1} value={choice.version??""}
            onChange={e=>revise({version:e.target.value?Number(e.target.value):undefined})}/></label>
          {selected.kind!=="workflow" && <label>{selected.kind==="text"?"示例文字":"示例 JSON 值"}
            <textarea rows={2} maxLength={12000} value={choice.value??""} onChange={e=>revise({value:e.target.value})}/>
          </label>}
          <label><input type="checkbox" checked={choice.confirmation===inputConfirmation(choice)}
            onChange={e=>set({...choice,confirmation:e.target.checked?inputConfirmation(choice):undefined})}/>
            {selected.self?"确认模拟本人提供并使用这个值":"模拟学生有权使用且已选定这个版本"}</label>
        </>}</>}
        <small>{reason??"本次模拟输入可用"}</small>
      </fieldset>;
    })}
  </section>;
}
