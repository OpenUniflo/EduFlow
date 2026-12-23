import {useState,type ReactNode} from "react";
import {useSearchParams} from "react-router-dom";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {MicroLearningPath} from "@/features/learning/micro/microLearning";
import {DraftMicroPreview} from "../authoring/DraftMicroPreview";
import type {IssuedMicroVersion} from "../authoring/previewMicroChoices";
import type {ClassCourseMap} from "./courseMap";
import {classPointLabel} from "./courseRelease";
import {ClassCourseCanvas} from "./ClassCourseCanvas";
import {CourseNodeReading} from "./CourseNodeReading";
import {courseSelection} from "./courseSurface";
import {panelParams,type EditorView} from "./editorView";
import {draftTask,simulateCourse,type SimulationFacts} from "./courseSimulation";
import type {PracticeTask} from "./model";
import {TeacherTaskPreview} from "./TeacherTaskPreview";

export function TeacherCoursePreview({snapshot,runtime,paths,issued,version,tools,memory,back,className}:{
  snapshot:ClassCourseMap;runtime:CourseRuntimeData;paths:MicroLearningPath[];version:number;
  issued?:{tasks:(PracticeTask & {releaseId:string})[];micro?:IssuedMicroVersion[]};
  className?:string;tools:ReactNode;memory:EditorView;back():void;
}){
  const [params,setParams]=useSearchParams();
  const [facts,set]=useState<SimulationFacts>({});
  const id=runtime.course.id;
  const tasks=issued?.tasks??[...new Set(snapshot.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>t.id))))].flatMap(key=>{
    const task=draftTask(runtime,snapshot,key);
    return task?[task]:[];
  });
  const activity=issued?issued.micro??[]:paths.map(p=>({id:p.id,pointId:p.knowledgeId,sourceCourseId:p.courseId,
    required:p.required,revision:p.revision??1,available:true,title:p.title}));
  const {progress,map,practice,taskStates,eligibility}=simulateCourse(snapshot,tasks,id,version,activity,facts);
  const point=courseSelection(map,params)??map.chapters.flatMap(c=>c.nodes).find(p=>p.tasks.some(t=>t.id===params.get("task")));
  const key=point?.id??"";
  const choices=tasks.filter(t=>snapshot.chapters.some(c=>c.nodes.some(n=>n.id===key && n.tasks.some(item=>item.id===t.id))));
  const task=choices.find(t=>t.id===params.get("task") && taskStates.has(t.id));
  const frozen=issued?.tasks.find(t=>t.id===task?.id);
  function inspect(node?:string,task?:string){
    const next=panelParams(params);
    next.delete("point");
    if(node)next.set("node",node);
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
      tools={<><strong>学生视角 · 只读模拟</strong>{tools}<button onClick={()=>set({})}>重置模拟</button></>}
      nodeDetail={point && <CourseNodeReading map={map} node={point} taskStates={taskStates}
        openNode={inspect} openTask={id=>inspect(key,id)} progress={classPointLabel(progress,key)}
        notices={<>
          {progress.pending.includes(key) && <p>本学习点还有必修任务待发放。</p>}
          {progress.blocked?.includes(key) && <p>请先完成课程中要求的前置学习点。</p>}
          {progress.awaitingReview.includes(key) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
          {progress.optional.includes(key) && <p>选学，不计入课程完成进度。</p>}
          <details key={key}><summary>模拟学习情况 · 仅本次预览</summary>
            <label>原点状态<select value={facts.points?.[key]??""} onChange={e=>set({...facts,points:{...facts.points,
              [key]:e.target.value==="mastered"?"mastered":e.target.value?"learned":undefined}})}>
              <option value="">未学习</option><option value="learned">已学</option><option value="mastered">已掌握</option>
            </select></label>
            {(point.readingRequired || activity.some(p=>p.pointId===key)) && <label><input type="checkbox"
              checked={!!facts.completed?.[key]} onChange={e=>set({...facts,completed:{...facts.completed,[key]:e.target.checked}})}/>
              模拟已完成正文和微学习</label>}
            {choices.map(t=><div key={t.id}><label>{t.title}<select value={facts.tasks?.[t.id]??"ready"}
              onChange={e=>set({...facts,tasks:{...facts.tasks,[t.id]:e.target.value as NonNullable<SimulationFacts["tasks"]>[string]}})}>
              {!issued && <option value="pending">待发放</option>}<option value="ready">待完成</option><option value="submitted">待评价</option>
              <option value="needs_revision">需修改</option><option value="accepted">已通过</option></select></label>
              {!!t.outputContract?.references?.length && <label><input type="checkbox" checked={!!facts.inputs?.[t.id]}
                onChange={e=>set({...facts,inputs:{...facts.inputs,[t.id]:e.target.checked}})}/>模拟已选用全部所需输出</label>}
            </div>)}
          </details>
        </>} simulateReading activities={<DraftMicroPreview key={key} knowledgeId={key} issued={issued?.micro} paths={paths}/>}/>}/>
  </main>;
}
