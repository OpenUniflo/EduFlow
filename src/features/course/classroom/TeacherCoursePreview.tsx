import {useState,type ReactNode} from "react";
import {useSearchParams} from "react-router-dom";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {MicroLearningPath} from "@/features/learning/micro/microLearning";
import {DraftMicroPreview} from "../authoring/DraftMicroPreview";
import {simulationActivities,type TeachingEdition,type TeachingPlan} from "./simulationActivities";
import {linkedPractices,type ClassCourseMap} from "./courseMap";
import {classPointLabel,pointTimeLabel} from "./courseRelease";
import {initialScenario,simulateActivity,simulateReceipt} from "./simulationTimeline";
import {ClassCourseCanvas} from "./ClassCourseCanvas";
import {taskChoiceTitles} from "./labels";
import {CourseNodeReading} from "./CourseNodeReading";
import type {ChapterLocation} from "@/shared/learning/courseLocations";
import {courseLocation,PlacementChoice,selectPlacement,RelationSwitch,relationView,useRelationLayer} from "./courseSurface";
import {courseViewState,panelParams,type EditorView} from "./editorView";
import {SimulationInputFields} from "./SimulationInputFields";
import type {PreviewTask} from "./simulationIssues";
import {SimulationOriginals} from "./SimulationOriginals";
import {draftTask,simulateCourse,type SimulationFacts} from "./courseSimulation";
import PracticePreview from "./PracticePreview";
import {practicePosition} from "./TaskRound";
import {privatePracticeLabel,usePracticePreview,withPrivatePlacements} from "./practicePreviewContext";
import {TeacherTaskPreview} from "./TeacherTaskPreview";

export function TeacherCoursePreview({snapshot,runtime,paths,issued,plan,version,tools,memory,back,className,milestones}:{
  snapshot:ClassCourseMap;runtime:CourseRuntimeData;paths:MicroLearningPath[];version:number;
  issued?:TeachingEdition;plan?:TeachingPlan;
  milestones?:ReadonlyMap<string,string>;
  className?:string;tools:ReactNode;memory:EditorView;back():void;
}){
  const [params,setParams]=useSearchParams();
  const relationLayer=useRelationLayer(params);
  const [facts,set]=useState<SimulationFacts>(initialScenario);
  const id=runtime.course.id;
  const source=issued??plan;
  const pendingAllowed=!issued && !plan?.platform;
  const tasks:PreviewTask[]=source?.tasks??[...new Set(snapshot.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>t.id))))].flatMap(key=>{
    const task=draftTask(runtime,snapshot,key);
    return task?[task]:[];
  });
  const sample=usePracticePreview();
  const independent=sample && source?.independent?.filter(t=>t.courseId===id && !tasks.some(a=>a.id===t.id)) || [];
  const privateIds=new Set(independent.map(t=>t.id));
  const taskTitles=taskChoiceTitles([...tasks,...independent]);
  const activity=simulationActivities(snapshot,paths,source?.micro);
  const {progress,map:issuedMap,practice,taskStates,eligibility,canReview}=simulateCourse(snapshot,tasks,id,version,activity,facts,source);
  const map=withPrivatePlacements(issuedMap,snapshot,privateIds);
  for(const taskId of privateIds)taskStates.set(taskId,privatePracticeLabel);
  const relations=relationView(map, undefined, [...tasks,...independent],milestones,{planned:true,chain:relationLayer.chain});
  const showOutputs=courseViewState(params,"tree")==="tree" && relationLayer.output;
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
    set({...facts,inputs,tasks:{...facts.tasks,[id]:status},timeline:simulateReceipt(facts,id,status)});
  }
  function inspect(node?:string,task?:string,_layer?:boolean,place?:ChapterLocation){
    const next=panelParams(relationLayer.params);
    selectPlacement(next,map,node,place);
    if(task)next.set("task",task);
    setParams(next,{replace:true});
  }
  const exercise=independent.find(t=>t.id===params.get("task") && available.some(item=>item.id===t.id));
  if(exercise && selection.selected && !selection.missing)return <PracticePreview practice={{task:exercise}}
    className={className??"学生视角"} close={()=>inspect(key)}
    position={practicePosition(selection.selected,point?.title)} />;
  if(task)return <TeacherTaskPreview key={JSON.stringify([task.id,frozen && facts.originals?.[frozen.releaseId]])} draft={task} initialRelease={issued?version:undefined}
    frozen={frozen?{id:frozen.releaseId,className:className??"班级",roundNumber:frozen.roundNumber}:undefined}
    catalogVersion={plan?.source==="catalog"?String(plan.revision):undefined}
    picker={frozen && <SimulationOriginals task={frozen} targetTitle={taskTitles.get(frozen.id)} issues={issued?.issues} facts={facts} change={set}/>}
    simulation={eligibility(task)} change={status=>setPractice(task.id,status)} close={()=>inspect(key)}/>;
  return <main className="cw-page cw-course cw-class-course">
    {params.has("task") && !task && <p role="alert">这版课程中找不到可预览的任务，请检查任务位置和发放范围。</p>}
    <ClassCourseCanvas courseId={id} memory={memory} studentView back={back} backLabel="编辑" backTo="/teaching"
      displayOutputs={relations.cards} connections={showOutputs?relations.links:undefined} outputCounts={relations.counts}
      map={map} waits={progress.waits??{}} learned={new Set(progress.learned)} learning={new Set(progress.learning)}
      optional={new Set(progress.optional)} taskStates={taskStates} selected={key} placement={selection.selected} inspect={inspect} close={()=>inspect()}
      receiptCounts={practice.total?{submitted:practice.submitted,accepted:practice.accepted,total:practice.total}:undefined}
      relationControl={<RelationSwitch layer={relationLayer} simulation relations={relations} map={map}
        inspect={(id,place)=>inspect(id,undefined,undefined,place)}/>}
      tools={<><strong>学生视角 · 只读模拟</strong>{plan && <span>{plan.source==="catalog"?"平台当前发布版":"已保存草稿 v"+plan.revision}</span>}{tools}<button onClick={()=>set(initialScenario())}>重置模拟</button></>}
      nodeDetail={(selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading milestones={relations.cards} chapterId={selection.chapterId} lessonTitle={selection.selected?.lessonTitle} map={map} node={point} taskStates={taskStates} taskTitles={taskTitles} independent={privateIds}
        outputs={showOutputs?{relations,trace:relationLayer.trace,issue:"只读模拟 · 不读取学生私人版本",inspect:(id,place)=>inspect(id,undefined,undefined,place)}:undefined}
        openNode={inspect} openTask={id=>inspect(key,id)} progress={[classPointLabel(progress,key),
          pointTimeLabel(progress.times?.[key],step=>"模拟第 "+step+" 步")].filter(Boolean).join(" · ")}
        notices={<>
          {snapshot.chapters.some(c=>c.nodes.some(n=>n.id===key && n.tasks.some(t=>source?.incomplete?.includes(t.id)))) && <p role="alert">原发放的任务内容不完整，请核对题面。</p>}
          {source?.unknownMicro?.includes(key) && <p role="alert">未能核对这版小练习要求，暂不能确认学习资格。</p>}
          {progress.pending.includes(key) && <p>本学习点还有必修任务待发放。</p>}
          {progress.blocked?.includes(key) && <p>{source?.externalBlocks?.includes(key) && !facts.external?.[key]
            ? "请先在地图中完成本课程以外的必修前置学习。" : "请先完成课程中要求的前置学习点。"}</p>}
          {progress.awaitingReview.includes(key) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
          {progress.optional.includes(key) && <p>选学，不计入课程完成进度。</p>}
          <details key={key}><summary>模拟学习情况 · 仅本次预览</summary>
            <p>模拟第 {facts.timeline?.step??0} 步。按操作顺序演示，未读取学生记录。</p>
            <label>模拟发放时刻<select value={facts.timeline?.issued??""}
              onChange={e=>set({...facts,timeline:{...facts.timeline,issued:e.target.value?Number(e.target.value):undefined}})}>
              <option value="">未记录</option>
              <option value={0}>第 0 步</option>
              {!!facts.timeline?.issued && facts.timeline.issued!==facts.timeline.step &&
                <option value={facts.timeline.issued}>第 {facts.timeline.issued} 步</option>}
              {!!facts.timeline?.step && <option value={facts.timeline.step}>当前第 {facts.timeline.step} 步</option>}
            </select></label>
            {source?.externalBlocks?.includes(key) && <label><input type="checkbox" checked={!!facts.external?.[key]}
              onChange={e=>set({...facts,external:{...facts.external,[key]:e.target.checked}})}/>已满足该点全部课外前置要求</label>}
            <label>原点状态<select value={facts.points?.[key]??""} onChange={e=>set({...facts,points:{...facts.points,
              [key]:e.target.value==="mastered"?"mastered":e.target.value?"learned":undefined}})}>
              <option value="">未学习</option><option value="learned">已学</option><option value="mastered">已掌握</option>
            </select></label>
            {point.readingRequired && <label><input type="checkbox"
              checked={!!facts.readings?.[key]} onChange={e=>set({...facts,
                timeline:simulateActivity(facts,"readings",key,e.target.checked),
                readings:{...facts.readings,[key]:e.target.checked}})}/>
              已完成正文阅读</label>}
            {activity.filter(p=>p.pointId===key).map(p=>{
              const completed=facts.steps?.[p.id]??[];
              return <fieldset key={p.id}><legend>{p.title} · {completed.length}/{p.steps.length}</legend>
                {!p.steps.length && <small>当前版本无可用步骤</small>}
                {p.steps.map((step,index)=><label key={step}><input type="checkbox" checked={completed.includes(step)}
                  onChange={e=>{
                    const next=e.target.checked?[...completed,step]:completed.filter(s=>s!==step);
                    set({...facts,steps:{...facts.steps,[p.id]:next},
                      timeline:simulateActivity(facts,"paths",p.id,next.length===p.steps.length)});
                  }}/>
                  第 {index+1} 步</label>)}
              </fieldset>;
            })}
            {choices.map(t=><div key={t.id}><label>{taskTitles.get(t.id)??t.title}{t.roundNumber && " · 第 "+t.roundNumber+" 轮"}<select value={facts.tasks?.[t.id]??"ready"}
              onChange={e=>setPractice(t.id,e.target.value as NonNullable<SimulationFacts["tasks"]>[string])}>
              {pendingAllowed && <option value="pending">待发放</option>}<option value="ready">未开始</option><option value="started">已开始</option><option value="submitted">待评价</option>
              <option disabled={!canReview(t)} value="needs_revision">需修改</option><option disabled={!canReview(t)} value="accepted">已通过</option></select></label>
              {facts.tasks?.[t.id]==="accepted" && <label>
                <input type="checkbox" checked={facts.timeline?.reviewed?.[t.id]!==undefined}
                  onChange={e=>{
                    const step=(facts.timeline?.step??0)+1;
                    set({...facts,timeline:{...facts.timeline,step,
                      reviewed:{...facts.timeline?.reviewed,[t.id]:e.target.checked?step:undefined}}});
                  }}/>有评价时间记录</label>}
              {!canReview(t) && <small>无法确认本版评阅权限或验收标准，暂不能模拟评价。</small>}
              <SimulationOriginals task={t} targetTitle={taskTitles.get(t.id)} issues={issued?.issues} facts={facts} change={set}/>
              <SimulationInputFields task={t} checks={eligibility(t).inputChecks} inputs={facts.inputs} change={inputs=>set({...facts,inputs})}/>
            </div>)}
          </details>
        </>} activities={<DraftMicroPreview key={key} knowledgeId={key} issued={source?.micro} paths={paths}/>}/>}/>
  </main>;
}
