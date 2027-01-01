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
import {satisfiesReceipt} from "@/features/learning/state/pointProgress";
import { readingFailure } from "@/features/material/pages/readingPersistence";
import {buildMaterialDeepLink, resolveKnowledgeMaterialEntry} from "@/features/material/materialNavigation";
import {waitLabel} from "@/shared/learning/courseFrontier";
import {editionGraph,type CourseRuntimeData} from "../runtime/courseRuntime";
import type {OutputSummary} from "../learningPoints/outputConnections";
import {resolveCourseEntry} from "../pages/courseEntry";
import {projectCourseProgress} from "../path/courseLearnerProjection";
import {courseMicroAsset,selectAsset} from "../requiredMicro";
import {independentPlatformPractice,usePracticePreview} from "./practicePreviewContext";
import {ReadingConfirmation} from "./ReadingConfirmation";
import {ClassCourseCanvas} from "./ClassCourseCanvas";
import {taskChoiceTitles} from "./labels";
import {CourseExercise,CourseNodeReading} from "./CourseNodeReading";
import {useClassData} from "./client";
import {courseMap,teachingOrder} from "./courseMap";
import {locationParams,type ChapterLocation} from "@/shared/learning/courseLocations";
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
  const showOutputs=tree && !!owner && relationLayer.output;
  const output=useClassData<{outputs?:OutputSummary}>("platform-connections",{course:courseId,
    revision:runtime.revision??""},0,showOutputs && !personal,owner);
  const summary=personal || output.checking?undefined:output.data?.outputs;
  const preview=usePracticePreview();
  const relations=relationView(map,summary,runtime.assignments, runtime.revision ? preview?.milestones?.read(courseId,runtime.revision) : undefined,{chain:relationLayer.chain});
  const issue=personal?"个人课程暂不提供已保存的成果版本":output.status===403 || output.status===404?"无权读取或版本已变更":output.error ||
    (!output.data || output.checking?"正在读取成果…":!summary?"无权读取或版本已变更":undefined);
  const selection=courseLocation(map,params,params.has("closed")?undefined:chapterId);
  const point=selection.point;
  const state=point && progress.pointStates.get(point.id);
  const scope=point?selectAsset(micro,courseId,point.id):undefined;
  const visible=scope?.visible??[],active=scope?.pending;
  const issued=point?micro.issuedPoint?.(courseId,point.id):undefined;
  const changed=issued && issued.revision!==runtime.revision;
  const [failure,setFailure]=useState<{id:string;message:string}>();
  const taskStates=new Map(progress.assignments.map(a=>[a.assignmentId,a.status==="accepted"?"已通过":
    a.status==="submitted"?"待评价":a.status==="needs_revision"?"需修改":a.eligibility.reason||a.eligibility.cta]));
  const independent=new Set<string>();
  if (preview) for (const row of progress.assignments) {
    if (independentPlatformPractice(preview, owner, courseId, runtime.revision, row.assignmentId, row.status)) {
      independent.add(row.assignmentId);
      taskStates.set(row.assignmentId, row.eligibility.canStart ? "自学练习 · 无需提交" : row.eligibility.reason || "请先完成前置要求");
    }
  }
  const formal=independent.size ? progress.assignments.filter(a=>!independent.has(a.assignmentId)) : progress.assignments;
  const receiptCount=(criterion:"submitted"|"accepted")=>formal.filter(a=>
    satisfiesReceipt(a.status,false,criterion)).length;
  const returnTo=location.pathname+location.search+location.hash;
  const inspectNext=!!owner && !personal && runtime.assignments.length>0 && (!tree || !!point?.tasks.length);
  const suggestions=useCourseInspections(owner,inspectNext?[{id:courseId,revision:runtime.revision}]:[],
    JSON.stringify([generation,courseState?.updatedAt]));
  const current=suggestions?.get(courseId);
  const recommendation=current?platformNextPractice(runtime,current):undefined;
  const chapterNext=current && chapterId?platformNextPractice(runtime,current,practiceAdvice(current,{chapterId})):undefined;
  const next=chapterNext??recommendation;
  if(recommendation && point && current?.nextAction.nodeId===point.id && taskStates.has(recommendation.assignmentId))
    taskStates.set(recommendation.assignmentId,"下一步 · "+(independent.has(recommendation.assignmentId)?"自主练习":recommendation.action));
  const originalTask=params.get("station")?.replace(/^assignment:/,"");
  const originalAttempt=params.get("attemptId");
  if(originalTask && originalAttempt!==null && taskStates.has(originalTask))taskStates.set(originalTask,"查看指定提交");
  function login(){
    if(owner)return false;
    navigate("/login",{state:authGateState(location)});
    return true;
  }
  function inspect(id?:string,place?:ChapterLocation){
    const next=new URLSearchParams(relationLayer.params);
    for(const name of ["node","focus","station","point","layer","closed","attemptId","resultId"])next.delete(name);
    selectPlacement(next,map,id,place);
    if(!id && chapterId)next.set("closed","1");
    setParams(next,{state:location.state});
  }
  function openTask(id:string){
    if(login() || !taskStates.has(id))return;
    const original=id===originalTask && originalAttempt!==null;
    const place=selection.selected;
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
    <ClassCourseCanvas map={map} courseId={courseId} studentView signedIn={!!owner} memory={memory.current}
      sceneKey={courseSceneKey(owner,courseId,runtime.revision)}
      backLabel={entry.label} backTo={entry.returnTo} close={()=>inspect()} selected={point?.id??""}
      placement={selection.selected} inspect={(id,_task,_layer,place)=>inspect(id,place)} taskStates={taskStates} learned={progress.completedIds}
      learning={new Set([...progress.pointStates].filter(([,s])=>s.inProgress).map(([id])=>id))}
      optional={new Set([...progress.pointStates].filter(([,s])=>s.optional).map(([id])=>id))}
      waits={Object.fromEntries(progress.frontier.waiting.map(w=>[w.id,w.reason]))}
      receiptCounts={owner && formal.length?{total:formal.length,
        submitted:receiptCount("submitted"),accepted:receiptCount("accepted")}:undefined}
      displayOutputs={owner ? relations.cards : undefined}
      connections={showOutputs?relations.links:undefined} outputCounts={owner?relations.counts:undefined}
      nextPractice={next?<PracticeRouteNext next={next}
        destination={link=>({to:link.path,state:{returnTo:link.returnTo+"&view=route",courseEntry:entry}})}/>:
        inspectNext && !suggestions?<small role="status">正在核对学习建议…</small>:
        current?.nextAction.resourceKind==="assignment"?<small>暂时无法核对任务位置，请从课程中手动选择。</small>:undefined}
      relationControl={owner && <RelationSwitch layer={relationLayer} relations={relations} map={map}
        inspect={inspect} issue={issue} retry={!personal && output.error?output.reload:undefined}/>}
      nodeDetail={(selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading milestones={relations.cards} chapterId={selection.chapterId} lessonTitle={selection.selected?.lessonTitle} map={map} node={point} independent={independent} taskStates={taskStates} taskTitles={taskChoiceTitles(runtime.assignments)}
        outputs={showOutputs?{relations,trace:relationLayer.trace,issue,inspect,focus:relationLayer.focus,locate:relationLayer.locate}:undefined}
        openNode={inspect} openTask={openTask} openMaterial={openMaterial} progress={[state?.label,pointTimeLabel(state?.times)].filter(Boolean).join(" · ")}
        readingConfirmation={owner ? <ReadingConfirmation key={JSON.stringify([owner,courseId,runtime.revision,point.id])}
            courseId={courseId} revision={runtime.revision} pointId={point.id} minimum={point.minimumReadingSeconds??0}
            locked={state?.wait==="prerequisite"} onConfirmed={()=>refreshLearnerState(owner)}
            done={courseState?.readingResults?.revision===runtime.revision && Object.prototype.hasOwnProperty.call(courseState.readingResults.points,point.id)}/>:
            <button onClick={login}>登录后确认阅读</button>}
        notices={<>
          {failure?.id===point.id && <p role="alert">{failure.message}</p>}
          {changed?<p role="alert">课程版本已变化，请重新打开课程。</p>
            : scope?.issue==="unknown"?<p>原版小练习要求不完整，请联系教师核对。</p>
            : scope?.issue==="unavailable"?<p>原版必学小练习暂不可用，已完成的步骤仍然保留。</p>
            : issued?.binding==="empty"?<p>本版未安排小练习。</p>:null}
          {!changed && issued?.paths.map(path=>path.required && path.completedAt!==undefined &&
            !visible.some(item=>item.id===path.id) && <p key={path.id}>{path.title??"原版小练习"} · 已完成（原版本）</p>)}
          {state?.wait && <p>{waitLabel[state.wait]}</p>}
        </>} activities={visible.map(path=>{
          const done=scope?.done(path.id);
          const issuedPath=issued?.paths.find(p=>p.id===path.id && p.revision===path.revision);
          return <CourseExercise key={path.id} title={path.title} added={!!path.courseId} required={path.required}
            done={!!done} started={issuedPath?.started??(micro.getPathProgress(path.id)?.status==="in_progress")}
            reason={changed?"请重新打开当前版本。":state?.wait==="prerequisite"?"请先完成前置要求。":
              !done && active && active.id!==path.id?"请先完成「"+active.title+"」。":undefined}
            onOpen={()=>{
              if(login())return;
              const target=createMicroLearningNavigation(point.id,{courseId,pathId:path.id,revision:path.revision,returnTo});
              navigate(target.to,{state:{...target.state,learningOrigin:learningOrigin(returnTo),returnState:{courseEntry:entry},reviewPathId:done?path.id:undefined}});
            }}/>;
        })}/>}/>
    {session && <EduFlowAssistant className="ef-imm-assistant" context={{...coursePresentationContext({
      courseId,presentation:tree?"graph":"path",design:false,graph:focus,path:focus,capability:{}}),
      userRole:session.role,capabilities:session.capabilities}} contextLabel={map.title} drawerOpen={false}/>}
  </main>;
}
