import {useState,type ReactNode} from "react";
import {useSearchParams} from "react-router-dom";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {MicroLearningPath} from "@/features/learning/micro/microLearning";
import {DraftMicroPreview} from "../authoring/DraftMicroPreview";
import {simulationActivities,type TeachingEdition,type TeachingPlan} from "./simulationActivities";
import {linkedPractices,type ClassCourseMap} from "./courseMap";
import {classPointLabel} from "./courseRelease";
import {ClassCourseCanvas} from "./ClassCourseCanvas";
import {CourseNodeReading} from "./CourseNodeReading";
import {courseLocation,PlacementChoice,selectPlacement} from "./courseSurface";
import {panelParams,type EditorView} from "./editorView";
import {SimulationInputFields} from "./SimulationInputFields";
import {draftTask,simulateCourse,type SimulationFacts} from "./courseSimulation";
import {TeacherTaskPreview} from "./TeacherTaskPreview";

export function TeacherCoursePreview({snapshot,runtime,paths,issued,plan,version,tools,memory,back,className}:{
  snapshot:ClassCourseMap;runtime:CourseRuntimeData;paths:MicroLearningPath[];version:number;
  issued?:TeachingEdition;plan?:TeachingPlan;
  className?:string;tools:ReactNode;memory:EditorView;back():void;
}){
  const [params,setParams]=useSearchParams();
  const [facts,set]=useState<SimulationFacts>({});
  const id=runtime.course.id;
  const source=issued??plan;
  const pendingAllowed=!issued && !plan?.platform;
  const tasks=source?.tasks??[...new Set(snapshot.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>t.id))))].flatMap(key=>{
    const task=draftTask(runtime,snapshot,key);
    return task?[task]:[];
  });
  const activity=simulationActivities(snapshot,paths,source?.micro);
  const {progress,map,practice,taskStates,eligibility,canReview}=simulateCourse(snapshot,tasks,id,version,activity,facts,source);
  const query=new URLSearchParams(params);
  if(query.has("task") && !query.has("point") && !query.has("node"))query.set("station",query.get("task")!);
  for(const name of ["node","point"]){
    const alias=plan?.aliases?.[query.get(name)??""];
    if(typeof alias==="string")query.set(name,alias);
  }
  const selection=courseLocation(map,query);
  const point=selection.point;
  const key=point?.id??"";
  const available=point ? [...point.tasks,...linkedPractices(map,point)] : [];
  const choices=tasks.filter(t=>available.some(item=>item.id===t.id) || pendingAllowed && facts.tasks?.[t.id]==="pending" &&
    snapshot.chapters.some(ch=>ch.nodes.some(node=>node.id===key && node.tasks.some(item=>item.id===t.id))));
  const task=choices.find(t=>t.id===params.get("task") && taskStates.has(t.id));
  const frozen=issued?.tasks.find(t=>t.id===task?.id);
  function setPractice(id:string,status:NonNullable<SimulationFacts["tasks"]>[string]){
    const inputs={...facts.inputs};
    if(status==="pending"){
      // A later issue needs a fresh choice. Do not clear unrelated inputs.
      delete inputs[id];
      for(const consumer of tasks){
        if(!inputs[consumer.id])continue;
        const vals={...inputs[consumer.id]};
        for(const check of eligibility(consumer).inputChecks){
          const selected=vals[check.link.input];
          if(typeof selected==="object" && check.sources.some(s=>s.key===selected.origin && s.taskId===id))
            delete vals[check.link.input];
        }
        inputs[consumer.id]=vals;
      }
    }
    set({...facts,inputs,tasks:{...facts.tasks,[id]:status}});
  }
  function inspect(node?:string,task?:string){
    const next=panelParams(params);
    selectPlacement(next,map,node);
    if(task)next.set("task",task);
    setParams(next,{replace:true});
  }
  if(task)return <TeacherTaskPreview key={task.id} draft={task} initialRelease={issued?version:undefined}
    frozen={frozen?{id:frozen.releaseId,className:className??"班级"}:undefined}
    catalogVersion={plan?.source==="catalog"?String(plan.revision):undefined}
    simulation={eligibility(task)} close={()=>inspect(key)}/>;
  return <main className="cw-page cw-course cw-class-course">
    {params.has("task") && !task && <p role="alert">这版课程中找不到可预览的任务，请检查任务位置和发放范围。</p>}
    <ClassCourseCanvas courseId={id} memory={memory} studentView back={back} backLabel="编辑" backTo="/teaching"
      map={map} waits={progress.waits??{}} learned={new Set(progress.learned)} learning={new Set(progress.learning)}
      optional={new Set(progress.optional)} taskStates={taskStates} selected={key} inspect={inspect} close={()=>inspect()}
      receiptCounts={{submitted:practice.submitted,accepted:practice.accepted,total:practice.total}}
      tools={<><strong>学生视角 · 只读模拟</strong>{plan && <span>{plan.source==="catalog"?"平台发布版 ":"已保存草稿 v"}{plan.revision}</span>}{tools}<button onClick={()=>set({})}>重置模拟</button></>}
      nodeDetail={(selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading chapterId={selection.chapterId} map={map} node={point} taskStates={taskStates}
        openNode={inspect} openTask={id=>inspect(key,id)} progress={classPointLabel(progress,key)}
        notices={<>
          {snapshot.chapters.some(c=>c.nodes.some(n=>n.id===key && n.tasks.some(t=>source?.incomplete?.includes(t.id)))) && <p role="alert">原发放的任务内容不完整，请核对题面。</p>}
          {source?.unknownMicro?.includes(key) && <p role="alert">未能核对这版小练习要求，暂不能确认学习资格。</p>}
          {progress.pending.includes(key) && <p>本学习点还有必修任务待发放。</p>}
          {progress.blocked?.includes(key) && <p>请先完成课程中要求的前置学习点。</p>}
          {progress.awaitingReview.includes(key) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
          {progress.optional.includes(key) && <p>选学，不计入课程完成进度。</p>}
          <details key={key}><summary>模拟学习情况 · 仅本次预览</summary>
            {source?.externalBlocks?.includes(key) && <label><input type="checkbox" checked={!!facts.external?.[key]}
              onChange={e=>set({...facts,external:{...facts.external,[key]:e.target.checked}})}/>已满足该点全部课外前置要求</label>}
            <label>原点状态<select value={facts.points?.[key]??""} onChange={e=>set({...facts,points:{...facts.points,
              [key]:e.target.value==="mastered"?"mastered":e.target.value?"learned":undefined}})}>
              <option value="">未学习</option><option value="learned">已学</option><option value="mastered">已掌握</option>
            </select></label>
            {point.readingRequired && <label><input type="checkbox"
              checked={!!facts.readings?.[key]} onChange={e=>set({...facts,readings:{...facts.readings,[key]:e.target.checked}})}/>
              已完成正文阅读</label>}
            {activity.filter(p=>p.pointId===key).map(p=>{
              const completed=facts.steps?.[p.id]??[];
              return <fieldset key={p.id}><legend>{p.title} · {completed.length}/{p.steps.length}</legend>
                {!p.steps.length && <small>当前版本无可用步骤</small>}
                {p.steps.map((step,index)=><label key={step}><input type="checkbox" checked={completed.includes(step)}
                  onChange={e=>set({...facts,steps:{...facts.steps,[p.id]:e.target.checked?[...completed,step]:completed.filter(s=>s!==step)}})}/>
                  第 {index+1} 步</label>)}
              </fieldset>;
            })}
            {choices.map(t=><div key={t.id}><label>{t.title}<select value={facts.tasks?.[t.id]??"ready"}
              onChange={e=>setPractice(t.id,e.target.value as NonNullable<SimulationFacts["tasks"]>[string])}>
              {pendingAllowed && <option value="pending">待发放</option>}<option value="ready">未开始</option><option value="started">已开始</option><option value="submitted">待评价</option>
              <option disabled={!canReview(t)} value="needs_revision">需修改</option><option disabled={!canReview(t)} value="accepted">已通过</option></select></label>
              {!canReview(t) && <small>无法确认本版评阅权限或验收标准，暂不能模拟评价。</small>}
              <SimulationInputFields task={t} checks={eligibility(t).inputChecks} inputs={facts.inputs} change={inputs=>set({...facts,inputs})}/>
            </div>)}
          </details>
        </>} activities={<DraftMicroPreview key={key} knowledgeId={key} issued={source?.micro} paths={paths}/>}/>}/>
  </main>;
}
