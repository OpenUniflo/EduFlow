import {useState} from "react";
import {movePractice,practiceMoveOptions,type PracticeMove} from "../authoring/practiceLinks";
import type {CourseAuthoringDraftState} from "../authoring/courseAuthoringDraft";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {ClassCourseMap} from "./courseMap";
import {Modal} from "./RatingStudio";

const roles={practice:"练习",apply:"应用",assess:"考核"};

/** An explicit revision of evaluation terms. The ordinary edit form never
 * silently converts multiple assessment coverages into a single location. */
export function IndependentPractice({taskId,runtime,map,draft,saved,disabled,commit}:{
  taskId:string;runtime:CourseRuntimeData;map:ClassCourseMap;draft:CourseAuthoringDraftState;
  saved:boolean;disabled:boolean;
  commit:(state:CourseAuthoringDraftState,move?:PracticeMove)=>Promise<boolean>;
}){
  const [open,show]=useState(false);
  const [target,choose]=useState("");
  const [requirement,setRequirement]=useState("");
  const [error,fail]=useState("");
  const options=practiceMoveOptions(runtime,draft,taskId);
  if(!options)return null;
  const labels=new Map<string,string[]>();
  for(const chapter of map.chapters)for(const node of chapter.nodes){
    const titles=labels.get(node.id)??[];
    titles.push(chapter.title+" · "+node.title);
    labels.set(node.id,titles);
  }
  const name=(id:string)=>labels.get(id)?.join("、")??"位置待核对";
  const targets=options.targets.filter(id=>labels.has(id));
  const selected=targets.includes(target);
  const prerequisites=runtime.assignmentDependencies.filter(d=>d.targetAssignmentId===taskId && d.strength==="hard");
  const edges=map.relations?.filter(e=>e.target===target && e.strength!=="soft")??[];
  const blocked=map.relations?.some(e=>e.condition?.kind==="accepted" &&
    e.condition.taskId===taskId && options.from.some(c=>c.nodeId===e.source));
  function close(){
    if(disabled)return;
    show(false);choose("");setRequirement("");fail("");
  }
  async function confirm(){
    if(!selected || !requirement || disabled || blocked)return;
    const move:PracticeMove={taskId,pointId:target,required:requirement==="required",confirmed:true};
    const next=movePractice(runtime,draft,move);
    if(!next || !await commit(next,move)){
      fail("未能确认本次修改，请关闭弹窗并核对草稿、位置和编辑权限。");
      return;
    }
    show(false);
  }
  return <>
    <button disabled={disabled} onClick={()=>show(true)}>改为独立实践</button>
    {open && <Modal title="核对独立实践" close={close} footer={<>
      <button disabled={disabled} onClick={close}>取消</button>
      {saved ? <button className="cw-primary" disabled={disabled || blocked || !selected || !requirement}
        onClick={()=>void confirm()}>确认修改并保存草稿</button>
        : <button disabled={disabled} onClick={()=>void commit(draft)}>保存当前稿以核对位置</button>}
    </>}>
      <h3>{options.task.title}</h3>
      <p>只修改新版。原版的评价、学习记录与历史提交保留。</p>
      <h3>原位置将只保留链接</h3>
      <ul>{options.from.map(c=><li key={c.id}>{name(c.nodeId)} · {roles[c.role]} · {c.required?"必做":"选做"}
        {c.required && "。此任务将不再计入该点的完成条件。"}</li>)}</ul>
      <p>新版不再用此任务评定以上各点，也不再因这些关联要求逐点已学。另设的前置条件仍生效。</p>
      {blocked ? <p role="alert">后续学习点要求在原位置通过此任务。请先核对并调整该前置条件。</p>
        : !targets.length ? <p>请先在开放章节中新建一个独立学习点，或选择已有的独立实践位置。原位置和已有知识考核的位置不能使用。</p>
        : <><label>新的实践位置<select value={target} onChange={event=>choose(event.target.value)}>
          <option value="">选择学习点</option>
          {targets.map(id=><option key={id} value={id}>{name(id)}</option>)}
        </select></label>
        <label>对新位置的完成要求<select value={requirement} onChange={event=>setRequirement(event.target.value)}>
          <option value="">选择要求</option>
          <option value="required">必做 · {options.task.completionCriterion==="submitted"?"有效提交":options.task.completionCriterion==="accepted"?"评价通过":"完成条件待核对"}</option>
          <option value="optional">选做 · 不计入此点完成</option>
        </select></label></>}
      {selected && <><h3>新版开始条件</h3>
        <ul>
          {prerequisites.map(dep=><li key={dep.id}>须先通过「{runtime.assignments.find(a=>a.id===dep.sourceAssignmentId)?.title??"待核对任务"}」</li>)}
          {edges.map(edge=><li key={edge.id}>须先满足「{name(edge.source)}」的{edge.condition?.kind==="mastered"?"掌握":edge.condition?.kind==="accepted"?"指定任务通过":"完成"}要求</li>)}
          <li>新位置的必学小练习仍须完成。请按新位置核对材料和运行输入。</li>
        </ul></>}
      {error && <p role="alert">{error}</p>}
    </Modal>}
  </>;
}
