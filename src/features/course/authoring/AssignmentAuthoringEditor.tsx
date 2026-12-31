import { completionCriterion, completionLabel, DEFAULT_PRACTICE_CRITERION } from "../../../shared/learning/assignmentCompletion.js";
import { sortAssignments } from "@/features/material/materialOrdering";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { settingsSchema } from "../classroom/practiceSettings";
import { classroomSubmissionLabel, taskChoiceTitles } from "../classroom/labels";
import "../classroom/classroom.css";
import {applyAssignmentEdit,linkAssignment,planAssignmentUnlink} from "./assignmentEdit";
import {OutputContractEditor} from "./OutputContractEditor";
import {outputContractSchema,type OutputContract} from "../learningPoints/outputContract";
import { draftPracticeNotice } from "../classroom/practicePresentation";
import { Modal, RatingStudio, valueSummary } from '../classroom/RatingStudio'
import {withoutScores} from "../classroom/assessment"
import { PracticeSettingsEditor } from "../classroom/PracticeSettingsEditor";
import type { PracticeSettings } from "../classroom/model";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AssignmentDependency, AssignmentCoverage, AssignmentCoverageRole, CourseAssignment } from "@/features/course/types";

const splitLines = (value: string) => value.split("\n").map((line) => line.trim()).filter(Boolean);

/**
 * P2 practice authoring: one unified practice (problem, approach, one
 * submission). Retired answer/code/trace editors are not offered any more;
 * historical records remain readable through the runtime compatibility layer.
 */
export function AssignmentAuthoringEditor({ assignments, dependencies=[], coverages, courseId, knowledgeId, focus, onChange, dialog, openTask }: { dependencies?:AssignmentDependency[]; openTask?:(id?:string)=>void; assignments: CourseAssignment[]; coverages: AssignmentCoverage[]; focus?: CourseAssignment; courseId: string; knowledgeId: string; onChange: (assignments: CourseAssignment[], coverages: AssignmentCoverage[]) => void | boolean | Promise<boolean | undefined>; dialog?: {allowCriterion?:boolean;allowPracticeOnly?:boolean; kind?:"workflow"|"instruction"; close():void; field?:string; nodeTitle?:string; error?:string} }) {
  const taskTitles=useMemo(()=>taskChoiceTitles(assignments),[assignments]);
  const ordered = useMemo(() => sortAssignments(assignments), [assignments]);
  const linked = useMemo(() => ordered.filter((assignment) => assignment.pointPlacement?.nodeId===knowledgeId || coverages.some((coverage) => coverage.assignmentId === assignment.id && coverage.nodeId === knowledgeId)), [ordered, coverages, knowledgeId]);
  const [title, setTitle] = useState(focus?.title ?? "");
  const [description, setDescription] = useState(focus?.description ?? "");
  const [requirements, setRequirements] = useState(focus?.requirements.join("\n") ?? "");
  const [expectedOutput, setExpectedOutput] = useState(focus?.expectedOutput ?? "");
  const [criteria, setCriteria] = useState(focus?.acceptanceCriteria.join("\n") ?? "");
  const [minutes, setMinutes] = useState(String(focus?.estimatedMinutes ?? 20));
  const [contract,setContract]=useState<OutputContract>(focus?.outputContract ?? {outputs:[],references:[]});
  const [criterion,setCriterion]=useState(focus?completionCriterion(focus.completionCriterion):DEFAULT_PRACTICE_CRITERION);
  const [practiceOnly, setPracticeOnly] = useState(!!focus?.pointPlacement);
  const [required, setRequired] = useState(focus?.pointPlacement?.required ?? coverages.find(c=>c.assignmentId===focus?.id && c.nodeId===knowledgeId)?.required ?? true);
  const [role, setRole] = useState<AssignmentCoverageRole>(coverages.find(c=>c.assignmentId===focus?.id && c.nodeId===knowledgeId)?.role ?? "assess");
  const [workflow,setWorkflow]=useState((focus?.mode??dialog?.kind)==="workflow"),[template,setTemplate]=useState(focus?.workflowTemplateId??""),[editId,setEditId]=useState(focus?.id??"");
  const fresh=():PracticeSettings=>coursePreviewEnabled
    ? {submissionMode:"proofs",minimumRuns:1,cases:[]}
    : {minimumRuns:1,cases:dialog?[]:[{id:crypto.randomUUID(),name:"",input:{}}]};
  function taskSettings(value?:PracticeSettings,lines:string[]=[]):PracticeSettings {
    if(value?.rubric||value?.guidance)return withoutScores(value);
    if(!dialog)return value??fresh();
    return {...(value??fresh()),guidance:{source:"preset",criteria:(lines.length?lines:[""]).map(name=>({id:crypto.randomUUID(),name,description:""}))}};
  }
  const [settings,setSettings]=useState<PracticeSettings>(()=>taskSettings(focus?.classPractice,focus?.acceptanceCriteria));
  const [preview,showPreview]=useState(false)
  const studio=!!dialog&&workflow&&!!settings.guidance
  const [error,setError]=useState("");
  const unlinked=assignments.filter(a=>!a.pointPlacement && !linked.some(l=>l.id===a.id));
  const modal = useRef<HTMLDialogElement>(null);
  const [dirty, markDirty] = useState(false), [confirmClose, askClose] = useState(false), [saving, setSaving] = useState(false);
  const modalMode = !!dialog, initialField = dialog?.field;
  const needsConfirmation=!!focus && !completionCriterion(focus.completionCriterion);
  const editsCompletion=!!dialog && (!!dialog.allowCriterion || needsConfirmation);
  useLayoutEffect(() => {
    const el=modal.current;
    if (!modalMode || !el) return;
    const trigger=document.activeElement;
    el.showModal();
    el.querySelector<HTMLElement>('[data-field="'+(initialField || "title")+'"]')?.focus();
    return () => { el.close(); if(trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({preventScroll:true}); };
  },[modalMode,initialField]);
  const requestClose=()=>{ if(!saving){ if(dirty)askClose(true); else dialog?.close(); } };
  const create = async () => {
    if(saving)return;
    if (!title.trim()) {setError("请填写任务名称。");askClose(false);modal.current?.querySelector<HTMLInputElement>('[data-field="title"]')?.focus();return;}
    if (!dialog && (!description.trim() || !expectedOutput.trim())){setError("请填写任务说明和预期产出。");return;}
    if (!dialog && workflow && (!criteria.trim()||!template||(!coursePreviewEnabled && !settingsSchema.safeParse(settings).success))){setError("请补全工作流、案例、运行次数和任务要求。");return;}
    if(studio && settings.guidance?.criteria.some(c=>!c.name.trim())){
      setError("请填写每一项任务要求的名称。");return;
    }
    setError("");
    const assignmentId = editId || `assignment-${crypto.randomUUID()}`;
    const parsed=outputContractSchema.safeParse(contract);
    if (dialog?.allowCriterion && !parsed.success) {setError("请补全保留输出和引用的字段。");return;}
    const assignment: CourseAssignment = {
      outputContract:dialog?.allowCriterion && parsed.success
        ? (parsed.data.outputs.length || parsed.data.references.length ? parsed.data : undefined) : focus?.outputContract,
      id: assignmentId,
      courseId,
      order: editId ? assignments.find(a=>a.id===editId)?.order ?? assignments.length : assignments.length,
      title: title.trim(),
      description: description.trim(),
      requirements: splitLines(requirements),
      expectedOutput: expectedOutput.trim(),
      acceptanceCriteria: studio?settings.guidance!.criteria.map(c=>[c.name.trim(),c.description.trim()].filter(Boolean).join(" · ")):splitLines(criteria),
      completionCriterion:editsCompletion ? criterion : focus?.completionCriterion,
      ...(practiceOnly ? {pointPlacement:{nodeId:knowledgeId, required}} : {}),
      mode: workflow?"workflow":"instruction",
      ...(workflow?{workflowTemplateId:template,classPractice:settings}:{}),
      estimatedMinutes: Math.max(1, Number(minutes) || 1)
    };
    const coverage: AssignmentCoverage = { id: `${assignmentId}:coverage:${knowledgeId}`, assignmentId, nodeId: knowledgeId, role, required };
    setSaving(true);
    try {
    const next=applyAssignmentEdit(assignments,coverages,assignment,coverage,!!editId,editsCompletion);
    const saved=await onChange(next.assignments,next.coverages);
    if (saved===false || (dialog && !saved)) {setError("草稿未保存，请核对后再试。");askClose(false);return;}
    if(dialog){dialog.close();return;}
    } catch (e) {setError((e as Error).message);askClose(false);return;} finally {setSaving(false);}
    if (focus) return;
    setEditId("");setSettings(fresh());setCriterion(DEFAULT_PRACTICE_CRITERION);
    setTitle(""); setDescription(""); setRequirements(""); setExpectedOutput(""); setCriteria("");
  };
  const edit = (assignment: CourseAssignment) => {
    setCriterion(completionCriterion(assignment.completionCriterion));
    setEditId(assignment.id);setTitle(assignment.title);setDescription(assignment.description);setExpectedOutput(assignment.expectedOutput);
    setCriteria(assignment.acceptanceCriteria.join("\n"));setRequirements(assignment.requirements.join("\n"));setMinutes(String(assignment.estimatedMinutes??20));
    setWorkflow(assignment.mode==="workflow");setTemplate(assignment.workflowTemplateId??"");setSettings(taskSettings(assignment.classPractice,assignment.acceptanceCriteria));
    const coverage=coverages.find(c=>c.assignmentId===assignment.id&&c.nodeId===knowledgeId);setRequired(coverage?.required??true);setRole(coverage?.role??"assess");
  };
  const remove = (assignmentId:string)=>{
    const plan=planAssignmentUnlink(assignments,coverages,dependencies,assignmentId,knowledgeId);
    if(plan && (!openTask || window.confirm(plan.message)))onChange(plan.assignments,plan.coverages);
  };
  const move = (assignment: CourseAssignment, delta: number) => {
    const index = ordered.indexOf(assignment);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= ordered.length) return;
    const next = [...ordered];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((item, order) => ({ ...item, order })), coverages);
  };
  const outputEditor=dialog?.allowCriterion && <OutputContractEditor workflow={workflow} assignments={assignments}
    editing={focus?.id} value={contract} change={next=>{markDirty(true);setContract(next);setError("");}}/>;
  const linkedElsewhere = focus && coverages.some(c=>c.assignmentId===focus.id && c.nodeId!==knowledgeId);
  const placement = dialog?.allowPracticeOnly && !linkedElsewhere && <label><input type="checkbox" checked={practiceOnly}
      onChange={event=>setPracticeOnly(event.target.checked)}/>只安排实践，不考核知识掌握</label>;
  const requirementsFields = <div className="course-authoring-inline-actions">
        {!practiceOnly && <label>与学习点的关系<select value={role} onChange={(event) => setRole(event.target.value as AssignmentCoverageRole)}><option value="practice">练习</option><option value="apply">应用</option><option value="assess">考查</option></select></label>}
        <label>预计用时（分钟）<input type="number" min="1" value={minutes} onChange={(event) => setMinutes(event.target.value)} aria-label="预计分钟" /></label>
        {editsCompletion && <label>完成条件
          <select data-field="completion" value={criterion??""} onChange={event=>setCriterion(completionCriterion(event.target.value))}>
            {!criterion && <option value="" disabled>待核对，请在发布前选择</option>}
            <option value="submitted">有效提交</option><option value="accepted">评价通过</option>
          </select>
        </label>}
        <label className="cw-required"><input type="checkbox" checked={required} onChange={(event) => setRequired(event.target.checked)} />必修</label>
      </div>;
  const content = studio ? <div onChangeCapture={()=>{markDirty(true);setError("")}}>
  <RatingStudio settings={settings} template={template} setTemplate={setTemplate}
    change={v=>{markDirty(true);setError("");setSettings({...v,...(v.guidance?.source==="choose"&&!template?{inputSchema:v.inputSchema??{type:"object"},outputSchema:v.outputSchema??{type:"object"}}:{})})}}
    basics={<label>任务名称<input data-field="title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="实践标题" /></label>} body={<>
      <label>任务说明<textarea data-field="description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="问题描述 / 实现方式" /></label>
    <label>输出要求<textarea data-field="output" value={expectedOutput} onChange={e=>setExpectedOutput(e.target.value)} placeholder="列出学生应输出的内容和格式" /></label>
    {placement}
    {outputEditor}
    <details open={initialField==="completion" || needsConfirmation || undefined}><summary>提交要求与学习点设置</summary>
      <label>提交要求<textarea value={requirements} onChange={(event) => setRequirements(event.target.value)} placeholder="要求：每行一项" /></label>
      {requirementsFields}
    </details></>}/>
  </div> : null
  const taskType = <select data-field="type" aria-label="任务类型" value={workflow ? "workflow" : "instruction"}
    onChange={event => { markDirty(true); setError(""); setWorkflow(event.target.value === "workflow"); }}>
    <option value="instruction">一般实践</option>
    <option value="workflow">工作流实践</option>
  </select>;
  const fields = <section className={dialog ? "cw-practice-fields" : "atlas-drawer-section"}
    onChangeCapture={()=>{markDirty(true);setError("");}}>
    {!dialog && <><h3>实践任务</h3>{openTask ? <button className="atlas-secondary" onClick={()=>openTask()}>新建任务</button> : <label>任务类型{taskType}</label>}</>}
    {dialog && !workflow && <p className="cw-practice-notice">{dialog.allowCriterion ? "学生可提交文字或链接，教师可按评价标准批阅。" : draftPracticeNotice}</p>}
    <div className="course-authoring-field">
      {!openTask && <><label>任务名称<input data-field="title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="实践标题" /></label>
      <label>任务说明<textarea data-field="description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="问题描述 / 实现方式" /></label>
      <label>提交要求<textarea value={requirements} onChange={(event) => setRequirements(event.target.value)} placeholder="要求：每行一项" /></label>
      <label>预期产出<input data-field="output" value={expectedOutput} onChange={(event) => setExpectedOutput(event.target.value)} placeholder="预期输出" /></label>
      <label>{workflow?"任务要求":"评价标准"}<textarea data-field="criteria" value={criteria} onChange={(event) => setCriteria(event.target.value)} placeholder="验收标准：每行一项" /></label>
      {placement}
    {outputEditor}
      {requirementsFields}
      {workflow&&<PracticeSettingsEditor template={template} setTemplate={setTemplate} settings={settings} change={value=>{markDirty(true);setSettings(value);setError("");}}/>}
      {error&&<p role="alert">{error}</p>}{!dialog && <button onClick={create}>{editId?"保存任务修改":"添加任务"}</button>}</>}
      {!dialog&&!focus&&unlinked.length>0&&<label>关联已有任务<select value="" onChange={e=>{const task=unlinked.find(row=>row.id===e.target.value);if(task)onChange(assignments,linkAssignment(coverages,task,knowledgeId,crypto.randomUUID()));}}><option value="">选择任务</option>{unlinked.map(a=><option value={a.id} key={a.id}>{taskTitles.get(a.id)??a.title}{coverages.some(c=>c.assignmentId===a.id)?"":" · 草稿"}</option>)}</select></label>}
    </div>
    {!dialog && !focus && (linked.length ? <div className="atlas-assignment-switcher">{linked.map((assignment) => {
      const coverage = coverages.find((item) => item.assignmentId === assignment.id && item.nodeId === knowledgeId);
      const legacy = assignment.experience?.type;
      return <div className="atlas-assignment-row" key={assignment.id}><span>{assignment.order + 1}</span><strong>{taskTitles.get(assignment.id)??assignment.title}<small>统一实践 · {coverage?.role ?? "仅实践"} · {(coverage?.required ?? assignment.pointPlacement?.required) ? "必修" : "选修"}{legacy ? " · 含历史记录（只读）" : ""}</small></strong><button onClick={() => openTask ? openTask(assignment.id) : edit(assignment)}>编辑</button><button disabled={assignment === ordered[0]} onClick={() => move(assignment, -1)}>↑</button><button disabled={assignment === ordered[ordered.length - 1]} onClick={() => move(assignment, 1)}>↓</button><button className="danger" onClick={() => remove(assignment.id)}>解除关联</button></div>;
    })}</div> : <p>本学习点尚未关联实践任务。</p>)}
  </section>;
  if(!dialog)return fields;
  return <dialog ref={modal} className="cw-task-dialog rf-dialog" aria-label={focus?"编辑任务":"新建任务"} onKeyDown={e=>{
    if(e.key!=="Tab")return;
    const controls=[...e.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled,select:enabled,textarea:enabled,summary")].filter(el=>el.getClientRects().length);
    const first=controls[0],last=controls[controls.length-1];
    const next=e.shiftKey && document.activeElement===first?last:!e.shiftKey && document.activeElement===last?first:undefined;
    if(next){e.preventDefault();next.focus();}
  }} onCancel={e=>{if(e.target!==e.currentTarget)return;e.preventDefault();requestClose();}}>
    <header><div><small>{dialog.nodeTitle || "课程草稿"}</small><h2>{focus?"编辑任务":"新建任务"}</h2></div>
      <div className="rf rf-row">
        <small>{saving ? "正在保存…" : dirty || !focus ? "未保存" : "已保存"}</small>
        {taskType}
        <button onClick={()=>showPreview(true)}>预览题面</button>
      </div>
      <button aria-label="关闭任务窗口" disabled={saving} onClick={requestClose}>关闭</button></header>
    <div className="cw-task-scroll">{content??fields}</div>
    {!studio && preview && <Modal title={title || "未命名任务"} close={() => showPreview(false)}>
      {!workflow && <p className="cw-practice-notice">{dialog.allowCriterion ? "学生可提交文字或链接，教师可按评价标准批阅。" : draftPracticeNotice}</p>}
      {editsCompletion && <p>{completionLabel(criterion)}</p>}
      <h3>任务说明</h3><p>{description || "暂未填写"}</p>
      <h3>提交要求</h3><p>{requirements || "暂未填写"}</p>
      <h3>预期产出</h3><p>{expectedOutput || "暂未填写"}</p>
      <h3>{workflow?"任务要求":"评价标准"}</h3><p>{criteria || "暂未填写"}</p>
    </Modal>}
    {preview&&studio&&settings.guidance&&<Modal title={title||"未命名任务"} close={()=>showPreview(false)}>
      {editsCompletion && <p>{completionLabel(criterion)}</p>}
      <h3>任务说明</h3><p>{description}</p><h3>输出要求</h3><p>{expectedOutput}</p><p>{requirements}</p>
      {settings.submissionMode && <><h3>提交内容</h3><p>{classroomSubmissionLabel(settings)}</p></>}
      {settings.resource&&<><h3>参考资料</h3><p>{settings.resource}</p></>}
      <h3>测试案例</h3>{settings.cases.map(c=><p key={c.id}><b>{c.name}</b>　{valueSummary(c.input,settings.inputSchema)}</p>)}
      <h3>任务要求</h3>
      {settings.guidance.criteria.map(c=><p key={c.id}><b>{c.name}</b>　{c.description}</p>)}</Modal>}
    <footer>{studio&&error&&<p role="alert">{error}</p>}{dialog.error && <p role="alert">{dialog.error}</p>}
      {confirmClose ? <><strong>保留这次修改？</strong><button onClick={()=>askClose(false)}>继续编辑</button><button disabled={saving} onClick={dialog.close}>放弃修改</button></>
        : <button disabled={saving} onClick={requestClose}>取消</button>}
      <button className="cw-primary" disabled={saving} onClick={create}>{saving?"正在保存…":"保存草稿"}</button></footer>
  </dialog>;
}
