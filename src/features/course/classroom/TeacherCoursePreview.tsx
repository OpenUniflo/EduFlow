import { OutputLookup } from "./OutputLookup";
import {useState,type ReactNode} from "react";
import {useSearchParams} from "react-router-dom";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import {microReviewSteps,type MicroLearningPath} from "@/features/learning/micro/microLearning";
import {DraftMicroPreview} from "../authoring/DraftMicroPreview";
import {previewMicroChoices,type IssuedMicroVersion} from "../authoring/previewMicroChoices";
import type {ClassCourseMap} from "./courseMap";
import {classPointLabel} from "./courseRelease";
import {ClassCourseCanvas} from "./ClassCourseCanvas";
import {CourseNodeReading} from "./CourseNodeReading";
import {courseLocation,PlacementChoice,selectPlacement,OutputViewButton} from "./courseSurface";
import {panelParams,type EditorView} from "./editorView";
import {draftTask,inputExamples,simulateCourse,type SimulationFacts} from "./courseSimulation";
import type {PracticeTask} from "./model";
import {TeacherTaskPreview} from "./TeacherTaskPreview";

export function TeacherCoursePreview({snapshot,runtime,paths,issued,version,tools,memory,back,className}:{
  snapshot:ClassCourseMap;runtime:CourseRuntimeData;paths:MicroLearningPath[];version:number;
  issued?:{externalBlocks?:string[];tasks:(PracticeTask & {releaseId:string})[];micro?:IssuedMicroVersion[]};
  className?:string;tools:ReactNode;memory:EditorView;back():void;
}){
  const [params,setParams]=useSearchParams();
  const [facts,set]=useState<SimulationFacts>({});
  const id=runtime.course.id;
  const tasks=issued?.tasks??[...new Set(snapshot.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>t.id))))].flatMap(key=>{
    const task=draftTask(runtime,snapshot,key);
    return task?[task]:[];
  });
  const activity=[...new Set(snapshot.chapters.flatMap(ch=>ch.nodes.map(n=>n.id)))].flatMap(pointId=>
    previewMicroChoices(paths,pointId,issued ? issued.micro??[] : undefined).map(({id,path,label})=>{
      const frozen=issued?.micro?.find(m=>m.id===id);
      return {id,pointId,title:label,sourceCourseId:frozen?.sourceCourseId??path?.courseId,
        required:frozen?.required??path?.required??false,revision:frozen?.revision??path?.revision??1,
        available:!!path,steps:path?microReviewSteps(path).map(s=>JSON.stringify([s.unitId,s.stepId])):[]};
    }));
  const {progress,map,practice,taskStates,eligibility}=simulateCourse(snapshot,tasks,id,version,activity,facts,issued);
  const query=new URLSearchParams(params);
  if(query.has("task") && !query.has("point") && !query.has("node"))query.set("station",query.get("task")!);
  const selection=courseLocation(map,query);
  const point=selection.point;
  const key=point?.id??"";
  const choices=tasks.filter(t=>snapshot.chapters.some(c=>c.nodes.some(n=>n.id===key && n.tasks.some(item=>item.id===t.id))));
  const task=choices.find(t=>t.id===params.get("task") && taskStates.has(t.id));
  const frozen=issued?.tasks.find(t=>t.id===task?.id);
  function inspect(node?:string,task?:string){
    const next=panelParams(params);
    selectPlacement(next,map,node);
    if(task)next.set("task",task);
    setParams(next,{replace:true});
  }
  if(task)return <TeacherTaskPreview key={task.id} draft={task} initialRelease={issued?version:undefined}
    frozen={frozen?{id:frozen.releaseId,className:className??"班级"}:undefined}
    simulation={eligibility(task)} close={()=>inspect(key)}/>;
  return <main className="cw-page cw-course cw-class-course">
    <ClassCourseCanvas courseId={id} memory={memory} studentView back={back} backLabel="编辑" backTo="/teaching"
      map={map} waits={progress.waits??{}} learned={new Set(progress.learned)} learning={new Set(progress.learning)}
      optional={new Set(progress.optional)} taskStates={taskStates} selected={key} inspect={inspect} close={()=>inspect()}
      receiptCounts={{submitted:practice.submitted,accepted:practice.accepted,total:practice.steps.length}}
      relationControl={<OutputViewButton notice="教师预设 · 只读模拟">
        <OutputLookup map={map} declarations={tasks} inspect={inspect} preview/>
      </OutputViewButton>}
      connections={params.get("connections")==="output" ? [] : undefined}
      tools={<><strong>学生视角 · 只读模拟</strong>{tools}<button onClick={()=>set({})}>重置模拟</button></>}
      nodeDetail={(selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading chapterId={selection.chapterId} map={map} node={point} taskStates={taskStates}
        openNode={inspect} openTask={id=>inspect(key,id)} progress={classPointLabel(progress,key)}
        notices={<>
          {params.get("connections")==="output" && <section>
            <h3>预期成果 · 教师预设</h3>
            {choices.flatMap(task=>task.outputContract?.outputs??[]).length === 0 && <p>本学习点没有预设成果。</p>}
            {choices.map(source=>source.outputContract?.outputs.map(output=>{
              const uses=tasks.filter(t=>t.outputContract?.references.some(r=>
                r.taskId===source.id && r.outputId===output.id));
              return <p key={JSON.stringify([source.id,output.id])}>
                {output.name} · {source.title} · {uses.length ? "预计供 "+uses.map(t=>t.title).join("、")+" 使用" : "尚未指定用途"}
              </p>;
            }))}
          </section>}
          {progress.pending.includes(key) && <p>本学习点还有必修任务待发放。</p>}
          {progress.blocked?.includes(key) && <p>请先完成课程中要求的前置学习点。</p>}
          {progress.awaitingReview.includes(key) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
          {progress.optional.includes(key) && <p>选学，不计入课程完成进度。</p>}
          <details key={key}><summary>模拟学习情况 · 仅本次预览</summary>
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
              onChange={e=>set({...facts,tasks:{...facts.tasks,[t.id]:e.target.value as NonNullable<SimulationFacts["tasks"]>[string]}})}>
              {!issued && <option value="pending">待发放</option>}<option value="ready">未开始</option><option value="started">已开始</option><option value="submitted">待评价</option>
              <option value="needs_revision">需修改</option><option value="accepted">已通过</option></select></label>
              {t.outputContract?.references?.map(r=><label key={r.input}>{r.input} · {r.required?"必需":"可选"}
                <select value={facts.inputs?.[t.id]?.[r.input]??"missing"} onChange={e=>set({...facts,inputs:{...facts.inputs,
                  [t.id]:{...facts.inputs?.[t.id],[r.input]:e.target.value as keyof typeof inputExamples}}})}>
                  {Object.entries(inputExamples).map(([value,label])=><option key={value} value={value}>{label}</option>)}
                </select></label>)}
            </div>)}
          </details>
        </>} activities={<DraftMicroPreview key={key} knowledgeId={key} issued={issued?.micro} paths={paths}/>}/>}/>
  </main>;
}
