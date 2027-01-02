import { courseSceneKey } from "../immersive/courseTransition";
import {pointTimeLabel} from "./courseRelease";
import {useEffect,useMemo,useRef,useState} from "react";
import {useLocation,useNavigate,useParams,useSearchParams} from "react-router-dom";
import { learningOrigin } from "@/features/learning/progress/useLearningReturn";
import { useLearningLaunch } from "@/features/learning/progress/useLearningLaunch";
import {applicationServices,refreshLearnerState} from "@/app/services/applicationServices";
import {EduFlowAssistant} from "@/features/assistant/components/EduFlowAssistant";
import {coursePresentationContext} from "@/features/assistant/presentationContext";
import {authGateState} from "@/features/auth/authRedirect";
import type {MockSession} from "@/features/auth/types";
import {globalKnowledgeAccess,userKnowledgeAccess} from "@/features/knowledge/repository/KnowledgeRepository";
import {createMicroLearningNavigation} from "@/features/learning/micro/microLearning";
import {useOptionalUserCourseState} from "@/features/learning/progress/progressService";
import { readingFailure } from "@/features/material/pages/readingPersistence";
import {buildMaterialDeepLink, resolveKnowledgeMaterialEntry} from "@/features/material/materialNavigation";
import {waitLabel} from "@/shared/learning/courseFrontier";
import {editionGraph,type CourseRuntimeData} from "../runtime/courseRuntime";
import {resolveCourseEntry} from "../pages/courseEntry";
import {projectCourseProgress} from "../path/courseLearnerProjection";
import {courseMicroAsset,selectAsset} from "../requiredMicro";
import {courseStops} from "./courseStops";
import {coursePlacements} from "./coursePlacements";
import {pointSummary} from "../path/PointTrail";
import {hasPlatformDraft,privatePracticeLabel,usePracticePreview} from "./practicePreviewContext";
import {ReadingConfirmation} from "./ReadingConfirmation";
import {ClassCourseCanvas} from "./ClassCourseCanvas";
import {taskChoiceTitles} from "./labels";
import {CourseExercise,CourseNodeReading} from "./CourseNodeReading";
import {courseMap,teachingOrder} from "./courseMap";
import {locationParams,matchesLocation,type ChapterLocation} from "@/shared/learning/courseLocations";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {courseLocation,PlacementChoice,selectPlacement,RelationSwitch,relationView,useRelationLayer} from "./courseSurface";
import {courseViewState,type EditorView} from "./editorView";
import "./classroom.css";
import "./classCourseExperience.css";

import {useCourseInspections} from "../path/useCourseInspections";
import {platformNextPractice,practiceAdvice} from "../path/platformNextPractice";
import {PracticeRouteNext} from "../PracticeNextLinks";

/** Only resolve the platform facts and destinations here. Both adapters
 * render the same canvas, header, route, point reader and saved links. */
export default function PlatformCourse({runtime,session}:{runtime:CourseRuntimeData;session:MockSession|null}){
  const courseId=runtime.course.id;
  const owner=session?.userId;
  const personal=runtime.course.courseType==="personal";
  const readOnly=personal && runtime.course.lifecycle==="draft";
  const launch = useLearningLaunch(owner);
  const [params,setParams]=useSearchParams();
  const relationLayer=useRelationLayer(params);
  const location=useLocation();
  const {chapterId}=useParams();
  const navigate=useNavigate();
  const memory=useRef<EditorView>({});
  const courseState=useOptionalUserCourseState(owner,courseId);
  const entry=resolveCourseEntry(location.state,courseId);
  const [generation,refresh]=useState(0);
  const {microLearningRepository:micro,userKnowledgeRepository:knowledge}=applicationServices;
  useEffect(()=>{
    const update=()=>refresh(value=>value+1);
    const subscriptions=[knowledge.subscribe(update),micro.subscribe(update)];
    return ()=>subscriptions.forEach(stop=>stop());
  },[micro,knowledge]);
  const {map,progress}=useMemo(()=>{
    const graph=editionGraph(runtime,applicationServices.knowledgeRepository.getVisibleGraph(
      owner?userKnowledgeAccess(owner):globalKnowledgeAccess));
    const progress=projectCourseProgress({runtime,graph,courseState,records:owner?knowledge.getUserKnowledge(owner):[],
      microFor:id=>courseMicroAsset(micro,courseId,id)});
    const map=runtime.editionMap??courseMap(runtime,new Map(graph.nodes.map(node=>[node.id,node])),{},
      progress.orderedNodeIds,graph.edges.flatMap(e=>e.relation==="prerequisite" && !e.teachingExcludedCourseIds?.includes(courseId)
        ?[{id:e.id,source:e.source,target:e.target,strength:e.strength==="soft"?"soft" as const:"hard" as const}]:[]));
    if(!runtime.editionMap)map.teaching=teachingOrder(runtime);
    return {progress,map};
  },[owner,runtime,courseState,micro,knowledge,generation,courseId]);
  const tree=courseViewState(params,"tree")==="tree";
  const showProgress=tree && !!owner && relationLayer.progress;
  const preview=usePracticePreview();
  const selection=courseLocation(map,params,params.has("closed")?undefined:chapterId);
  const point=selection.point;
  const state=point && progress.pointStates.get(point.id);
  const scope=point?selectAsset(micro,courseId,point.id):undefined;
  const visible=scope?.visible??[],active=scope?.pending;
  const issued=point?micro.issuedPoint?.(courseId,point.id):undefined;
  const changed=issued && issued.revision!==runtime.revision;
  const [failure,setFailure]=useState<{id:string;message:string}>();
  // This adapter has no class delivery, including for learners with old receipts.
  const independent=new Set(runtime.assignments.map(a=>a.id));
  const taskStates=new Map((readOnly?[]:progress.assignments).map(a=>[a.assignmentId,
    a.eligibility.canStart || a.eligibility.viewOnly ? privatePracticeLabel :
      a.eligibility.reason || "请先完成前置要求"]));
  const returnTo=location.pathname+location.search+location.hash;
  const inspectNext=!!owner && !personal && runtime.assignments.length>0 && (!tree || !!point?.tasks.length);
  const suggestions=useCourseInspections(owner,inspectNext?[{id:courseId,revision:runtime.revision}]:[],
    JSON.stringify([generation,courseState?.updatedAt]));
  const current=suggestions?.get(courseId);
  const recommendation=current?platformNextPractice(runtime,current):undefined;
  const chapterNext=current && chapterId?platformNextPractice(runtime,current,practiceAdvice(current,{chapterId})):undefined;
  const next=chapterNext??recommendation;
  if(tree && recommendation && point && current?.nextAction.nodeId===point.id && taskStates.has(recommendation.assignmentId))
    taskStates.set(recommendation.assignmentId,"下一步 · 自主练习");
  const originalTask=params.get("station")?.replace(/^assignment:/,"");
  const originalAttempt=params.get("attemptId");
  if(originalTask && originalAttempt!==null && taskStates.has(originalTask))taskStates.set(originalTask,"查看指定提交");
  const listedNext = next && !originalAttempt && next.links.length === 1 && point &&
    selection.selected && matchesLocation(next.links[0].origin,selection.selected) &&
    point.tasks.some(task => task.id === next.assignmentId) && current?.nextAction.nodeId === point.id &&
    taskStates.has(next.assignmentId) && next.assignmentId === recommendation?.assignmentId ? next.assignmentId : undefined;
  const source=owner && runtime.revision ? preview?.milestones : undefined;
  const relations=relationView(map,source?.read(courseId,runtime.revision??""),
    source?.progress(courseId,runtime.revision??""),{...relationLayer,states:taskStates});
  const learning=new Set([...progress.pointStates].filter(([,s])=>s.inProgress).map(([id])=>id));
  const optional=new Set([...progress.pointStates].filter(([,s])=>s.optional).map(([id])=>id));
  const waits=Object.fromEntries(progress.frontier.waiting.map(w=>[w.id,w.reason]));
  function routePlan(){
    const places=new Map(coursePlacements(map).map(place=>[place.viewId,place]));
    const {placements}=courseStops(map,progress.completedIds,"learner",taskStates,learning,true,optional,waits);
    const points=placements.map(step=>{
      const place=places.get(step.id)!;
      const asset=progress.microByNode.get(step.nodeId);
      return {...step,place,summary:pointSummary(step,place.node.tasks.length,asset?.facts?.length || (asset?.pathId ? 1 : 0))};
    });
    const available=points.filter(p=>p.status!=="locked");
    const draft=readOnly?undefined:progress.assignments.find(task=>
      hasPlatformDraft(preview,owner,courseId,runtime.revision,task) &&
      available.some(p=>p.nodeId===task.nodeId && p.place.node.tasks.some(t=>t.id===task.assignmentId)));
    const id=draft?.assignmentId ?? (next?.links.length===1 && taskStates.get(next.assignmentId)===privatePracticeLabel ? next.assignmentId : undefined);
    const linked=id && available.find(p=>p.nodeId===(draft?.nodeId ?? current?.nextAction.nodeId) &&
      p.place.node.tasks.some(t=>t.id===id) && (draft || next && matchesLocation(next.links[0].origin,p.place)));
    const dest=linked || available.find(p=>p.nodeId===current?.nextAction.nodeId) ||
      available.find(p=>p.status==="current") || available.find(p=>!p.learned) || available[0];
    const asset=dest && progress.microByNode.get(dest.nodeId);
    const exercise=!linked && dest && !dest.learned && asset?.started && !asset.issue && asset.pathId ?
      selectAsset(micro,courseId,dest.nodeId).visible.find(path=>path.id===asset.pathId) : undefined;
    const label=readOnly?"查看学习点":linked?draft?"继续实践":"开始实践":exercise?"继续练习":
      dest?.learned?"回顾学习":dest && learning.has(dest.nodeId)?"继续学习":"开始学习";
    return {points,current:dest?.id,label,taskAction:linked && id?{id,label}:undefined,exercise,resume:()=>{
      if(!dest)return;
      if(!readOnly && linked && id)openTask(id,linked.place);
      else if(!readOnly && exercise)openExercise(dest.nodeId,exercise);
      else inspect(dest.nodeId,dest.place);
    }};
  }
  const study=tree ? undefined : routePlan();
  function openExercise(nodeId:string,path:typeof visible[number],done=false){
    if(login())return;
    const target=createMicroLearningNavigation(nodeId,{courseId,pathId:path.id,revision:path.revision,returnTo});
    navigate(target.to,{state:{...target.state,learningOrigin:learningOrigin(returnTo),returnState:{courseEntry:entry},reviewPathId:done?path.id:undefined}});
  }
  function login(){
    if(owner)return false;
    navigate("/login",{state:authGateState(location)});
    return true;
  }
  function inspect(id?:string,place?:ChapterLocation,milestone?:string){
    const next=new URLSearchParams(relationLayer.params);
    for(const name of ["node","focus","station","point","layer","closed","attemptId","resultId"])next.delete(name);
    if(showProgress && id && !milestone){
      next.delete("connections");
      next.delete("chain");
    }
    selectPlacement(next,map,id,place,milestone);
    if(!id && chapterId)next.set("closed","1");
    setParams(next,{state:location.state});
  }
  function openTask(id:string,place=selection.selected){
    if(login() || !taskStates.has(id))return;
    const original=id===originalTask && originalAttempt!==null;
    const query=place?.node.tasks.some(t=>t.id===id)?
      new URLSearchParams({edition:runtime.revision,point:place.node.id,...locationParams(place)}).toString():"";
    const path=practiceDestination({kind:"platform",courseId,assignmentId:id,
      ...(original?{attemptId:originalAttempt,resultId:params.get("resultId")??undefined}:{})});
    navigate(path+(query?(original?"&":"?")+query:""),{state:{returnTo,courseEntry:entry}});
  }
  async function openMaterial(id:string){
    if(!point || login() || !owner)return;
    const target=resolveKnowledgeMaterialEntry(runtime,point.id,id);
    if (!target || !point.materials.some(material=>material.id===id)) {
      setFailure({id:point.id,message:"无法核对这份资料的学习片段，请重新打开课程。"});
      return;
    }
    const {segmentId}=target;
    setFailure(undefined);
    const to=buildMaterialDeepLink({courseId,materialId:id,segmentId,edition:runtime.revision});
    const origin={returnTo,learningOrigin:learningOrigin(returnTo),returnState:{courseEntry:entry}};
    if(state?.wait==="prerequisite") navigate(to,{state:origin});
    else await launch({courseId,materialId:id,nodeId:point.id,revision:runtime.revision,segmentId,to,...origin,
      onError:error=>setFailure({id:point.id,message:readingFailure(error, "open").message})});
  }
  const focus=point?{knowledgeId:point.id,chapterId:selection.chapterId,
    lessonId:selection.selected?.lessonId,positionId:selection.selected?.positionId}:{};
  if((originalAttempt!==null || params.has("resultId")) &&
    (!originalAttempt || !originalTask || !point?.tasks.some(t=>t.id===originalTask)))
    return <main className="cw-page"><p role="alert">无法在当前位置查看指定提交。</p>
      <button onClick={()=>navigate(entry.returnTo)}>返回{entry.label}</button></main>;
  return <main className="cw-page cw-course cw-class-course">
    <ClassCourseCanvas map={map} courseId={courseId} studentView={!readOnly} signedIn={!!owner} memory={memory.current}
      sceneKey={courseSceneKey(owner,courseId,runtime.revision)}
      backLabel={entry.label} backTo={entry.returnTo} close={()=>inspect()} selected={point?.id??""}
      placement={selection.selected} inspect={(id,task,milestone,place)=>inspect(id,place,milestone?task:undefined)} taskStates={taskStates} learned={progress.completedIds}
      learning={learning} optional={optional} waits={waits} study={study}
      milestones={relations} progress={showProgress}
      listedNext={listedNext}
      nextPractice={next?<PracticeRouteNext next={next}
        destination={link=>({to:link.path,state:{returnTo:link.returnTo+"&view=route",courseEntry:entry}})}/>:
        inspectNext && !suggestions?<small role="status">正在核对学习建议…</small>:
        current?.nextAction.resourceKind==="assignment"?<small>暂时无法核对任务位置，请从课程中手动选择。</small>:undefined}
      relationControl={readOnly?<span>草稿预览 · 只读</span>:owner && <RelationSwitch layer={relationLayer} relations={relations}/>}
      nodeDetail={(selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading listedNext={tree?listedNext:undefined} milestones={relations.cards} chapterId={selection.chapterId} lessonTitle={selection.selected?.lessonTitle} map={map} node={point} independent={independent} unavailableLabel={readOnly?"草稿预览":undefined} taskStates={taskStates} taskTitles={taskChoiceTitles(runtime.assignments)}
        restricted={!tree && state?.wait==="prerequisite"} taskAction={selection.selected?.viewId===study?.current ? study?.taskAction : undefined}
        progressView={showProgress?{relations,trace:relationLayer.trace,restricted:state?.wait==="prerequisite"}:undefined}
        openNode={inspect} openTask={openTask} openMaterial={readOnly?undefined:openMaterial} progress={[state?.label,pointTimeLabel(state?.times)].filter(Boolean).join(" · ")}
        readingConfirmation={readOnly?null:owner ? <ReadingConfirmation key={JSON.stringify([owner,courseId,runtime.revision,point.id])}
            courseId={courseId} revision={runtime.revision} pointId={point.id} minimum={point.minimumReadingSeconds??0}
            locked={state?.wait==="prerequisite"} onConfirmed={()=>refreshLearnerState(owner)}
            done={courseState?.readingResults?.revision===runtime.revision && Object.prototype.hasOwnProperty.call(courseState.readingResults.points,point.id)}/>:
            <button onClick={login}>登录后确认阅读</button>}
        notices={readOnly?<p>个人课草稿仅供预览，发布后才能开始学习。</p>:<>
          {failure?.id===point.id && <p role="alert">{failure.message}</p>}
          {changed?<p role="alert">课程版本已变化，请重新打开课程。</p>
            : scope?.issue==="unknown"?<p>原版小练习要求不完整，请联系教师核对。</p>
            : scope?.issue==="unavailable"?<p>原版必学小练习暂不可用，已完成的步骤仍然保留。</p>
            : issued?.binding==="empty"?<p>本版未安排小练习。</p>:null}
          {!changed && issued?.paths.map(path=>path.required && path.completedAt!==undefined &&
            !visible.some(item=>item.id===path.id) && <p key={path.id}>{path.title??"原版小练习"} · 已完成（原版本）</p>)}
          {state?.wait && <p>{waitLabel[state.wait]}</p>}
        </>} activities={!readOnly && !!visible.length && <section><h3>小练习</h3>{visible.map(path=>{
          const done=scope?.done(path.id);
          const issuedPath=issued?.paths.find(p=>p.id===path.id && p.revision===path.revision);
          return <CourseExercise key={path.id} title={path.title} added={!!path.courseId} required={path.required}
            done={!!done} started={issuedPath?.started??(micro.getPathProgress(path.id)?.status==="in_progress")}
            reason={changed?"请重新打开当前版本。":state?.wait==="prerequisite"?"请先完成前置要求。":
              !done && active && active.id!==path.id?"请先完成「"+active.title+"」。":undefined}
            action={study?.exercise?.id===path.id ? "继续练习":undefined}
            onOpen={()=>openExercise(point.id,path,done)}/>;
        })}</section>}/>}/>
    {session && <EduFlowAssistant className="ef-imm-assistant" context={{...coursePresentationContext({
      courseId,presentation:tree?"graph":"path",design:false,graph:focus,path:focus,capability:{}}),
      userRole:session.role,capabilities:session.capabilities}} contextLabel={map.title} drawerOpen={false}/>}
  </main>;
}
