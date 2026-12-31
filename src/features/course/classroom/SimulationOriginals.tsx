import type {SimulationFacts} from "./courseSimulation";
import type {TeachingIssues,PreviewTask} from "./simulationIssues";

export function SimulationOriginals({task,targetTitle,issues,facts,change}:{
  task:PreviewTask;targetTitle?:string;issues?:TeachingIssues;facts:SimulationFacts;change(next:SimulationFacts):void;
}){
  const target=task.releaseId;
  if(!target || !issues?.prerequisites.length)return null;
  const originals=facts.originals?.[target];
  return <>{task.prerequisites.map(id=>{
    const options=issues.prerequisites.filter(p=>p.taskId===id);
    if(!options.length)return null;
    const assumption=originals?.[id];
    const selected=options.find(row=>row.releaseId===assumption?.releaseId);
    const legend="“"+(targetTitle??task.title)+"”的前置任务 · "+(selected??options[0]).title;
    const allowed=selected?.canReview && selected.completion.criterion;
    const revise=(releaseId:string,passed=false)=>{
      const step=(facts.timeline?.step??0)+1;
      change({...facts,timeline:{...facts.timeline,step},originals:{
        ...facts.originals,[target]:{...originals,[id]:{releaseId,reviewed:passed?step:undefined}},
      }});
    };
    return <fieldset key={id}>
      <legend>{legend}</legend>
      <label>模拟原发放轮次<select aria-label={"模拟原发放轮次 · "+legend} value={selected?.releaseId??""} onChange={e=>revise(e.target.value)}>
        <option value="">未指定，待核对</option>
        {options.map(row=><option key={row.releaseId} value={row.releaseId}>第 {row.roundNumber} 轮 · {row.title}</option>)}
      </select></label>
      {allowed && selected?<label><input type="checkbox" checked={assumption?.reviewed!==undefined}
        onChange={e=>revise(selected.releaseId,e.target.checked)}/>假设此轮前置任务已评价通过</label>:
        selected && <small>原件、完成条件或评阅权限不完整，无法模拟通过。</small>}
      <small>仅模拟本次任务的前置条件，不改变其他轮次的进度或成果权限。</small>
    </fieldset>;
  })}</>;
}
