import {waitLabel} from "@/shared/learning/courseFrontier";
import { useAssistantRegistration } from "@/features/assistant/AssistantSurfaceContext";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import { fallbackAssistantContext } from "@/features/assistant/presentationContext";
import { atlasEnabled, coursePreviewEnabled } from "@/shared/atlasVisibility";
import { archiveHref } from "@/features/archive/model/atlasParams";
import {ChevronDown} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import { ClassReadState } from "./ClassReadState";
import { useActivationGuard } from "@/shared/ui/useActivationGuard";
import { courseSceneKey } from "../immersive/courseTransition";
import {PracticeRouteNext} from "../PracticeNextLinks";
import {classNextLinks,sameClassTarget,matchesRecommendation} from "./classNextPractice";
import {matchesLocation, type ChapterLocation} from "@/shared/learning/courseLocations";
import {courseLocation,PlacementChoice,selectPlacement,RelationSwitch,relationView,useRelationLayer} from "./courseSurface";
import {applicationServices} from "@/app/services/applicationServices";
import { learningOrigin } from "@/features/learning/progress/useLearningReturn";
import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import { classPointLabel, pointTimeLabel, type ClassPointSummary, type CourseAccess } from "./courseRelease";
import {
  lazy,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import type { MockSession } from "@/features/auth/types";
import { ClassCourseCanvas } from "./ClassCourseCanvas";
import { courseViewState, type EditorView } from "./editorView";
import { studentPractice } from "./studentPractice";
import { resolveCourseEntry } from "../pages/courseEntry";

import { CourseExercise, CourseNodeReading } from "./CourseNodeReading";
import { ReadingConfirmation } from "./ReadingConfirmation";
import { useClassData } from "./client";
import { studentCourseVersions } from "./courseCatalog";
import type { ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";
import { practiceHeading, practicePosition, RoundContext, TaskAccessCheck } from "./TaskRound";
import { classStudyPlan } from "./classStudyPlan";
import { privateDraftKey, usePracticePreview, type PrivatePractice } from "./practicePreviewContext";
import { coursePlacements } from "./coursePlacements";
import { roundLabel, studentTaskStatus } from "./studentCourseTasks";
import "../pages/coursePage.css";
import "./classroom.css";
import "./classCourseExperience.css";

const PracticePreview = lazy(() => import("./PracticePreview"));
const ReceiptHistory = lazy(() =>
  import("./SubmittedWorkRoute").then(m=>({default:m.SubmittedWorkRoute})),
);
const StudentTask = lazy(() =>
  import("./StudentWork").then((m) => ({ default: m.StudentTask })),
);

type ClassroomEntry = { label: string; returnTo: string };

// Keep the originating edition in the path and the exact placement in the
// query, including on refresh and when switching rounds inside the task.
function courseParams(params:URLSearchParams) {
  const next=new URLSearchParams(params);
  if(next.has("nextRound"))clearAdvice(next);
  for(const key of ["item","task","receipt","canvas"])next.delete(key);
  return next;
}

function clearAdvice(params:URLSearchParams){
  params.delete("nextRound");
  params.delete("edition");
}

/** Validate a recommendation once opened, and again on every roster refresh.
 * When this visit produces a new receipt, it becomes an ordinary task visit.
 * The original round stays selected even if the frontier advances. */
function PracticeEntry({advice,same,current,receipt,checking,recorded,reselect,children}:{
  advice:boolean;same:boolean;current:boolean;receipt?:string;checking:boolean;
  recorded:()=>void;reselect:()=>void;children:ReactNode;
}){
  const [previous]=useState(()=>advice && same && current ? receipt??"" : undefined);
  const submitted=advice && same && previous!==undefined && !!receipt && receipt!==previous;
  useEffect(()=>{
    if(submitted && !checking)recorded();
  },[submitted,checking,recorded]);
  if(advice && (!same || !current && !submitted && (!checking || previous===undefined)))return <main className="cw-page">
    {checking?<p role="status">正在核对学习位置和发放轮次…</p>:<>
      <p role="alert">这条学习建议已失效，请回到课程核对当前任务。</p>
      <button onClick={reselect}>返回课程重新选择</button>
    </>}
  </main>;
  return children;
}

// Preserve a reader’s focus during a background check, but do not let a
// pending grant activate a task or post a completion through the course UI.
function pauseCourseAction(event:React.SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function classroomEntry(state: unknown): ClassroomEntry {
  const resolved = resolveCourseEntry(state, "");
  if (!state) return { label: "我的课程", returnTo: "/?panel=1" };
  if (resolved.source === "archive")
    return { label: "地图", returnTo: resolved.returnTo };
  if (resolved.source === "my")
    return { label: "我的课程", returnTo: resolved.returnTo };
  return { label: resolved.label, returnTo: resolved.returnTo };
}

export function StudentCourse({ session }: { session: MockSession }) {
  const owner = session.userId;
  const registerAssistant = useAssistantRegistration();
  const preview = usePracticePreview();
  const { deliveryId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const relationLayer=useRelationLayer(params);
  const memory = useMemo<EditorView>(() => ({}), [deliveryId]);
  const activeId = params.get("task");
  const acceptBack = useActivationGuard(params.get("receipt"));
  const opening = useRef<string | null>(null);
  useLayoutEffect(() => { opening.current = null; }, [location.key]);
  const view = courseViewState(params, "tree");
  const mapQuery = useClassData<Partial<ClassPointSummary> & {
    map: ClassCourseMap;
    revision: number;
  }>("course-map", { id: deliveryId }, 0, true, owner);
  // Only retain the same route and learner while rechecking authorization.
  // A changed scope or a denied read drops its previous content immediately.
  const taskRoute=activeId || params.get("item");
  const mine = useClassData<{ deliveries: StudentDelivery[]; access?: CourseAccess[] }>(
    "mine",
    {},
    0,
    true,
    JSON.stringify([owner,deliveryId,taskRoute]),
    true,
  );
  const rows = mine.data?.deliveries ?? [];
  const grants = mine.data?.access ?? [];
  useEffect(()=>{
    if(!mine.data)return;
    const paths=mine.data.access?.flatMap(g=>g.micro?.filter(p=>p.available)??[])??[];
    void applicationServices.microLearningRepository.refreshIssued?.(owner,paths.length?paths:undefined).catch(()=>{});
  },[owner,mine.data]);
  const here = rows.find((delivery) => delivery.id === deliveryId) ?? grants.find(grant => grant.id === deliveryId);
  const entry = useMemo(() => classroomEntry(location.state), [location.state]);
  // A route change invalidates the roster before the task itself loads. Carry
  // only the clicked label through that gap, never an old task or its actions.
  const scope = JSON.stringify([owner, deliveryId, mapQuery.data?.revision]);
  const [lastVisit,setLastVisit]=useState<{scope:string;id:string;search:string}>();
  const visited=activeId && mapQuery.data && rows.some(row=>row.id===activeId) ? activeId : undefined;
  useEffect(()=>{
    if(visited)setLastVisit({scope,id:visited,search:location.search});
  },[scope,visited,location.search]);
  const [intent, setIntent] = useState<{scope: string; id: string; title: string}>();
  useEffect(() => {
    if (mine.data || mine.error || mapQuery.error) setIntent(undefined);
  }, [mine.data, mine.error, mapQuery.error]);
  const openDelivery = useCallback(
    (id: string, resumeFrom?:string) => {
      if (id === activeId || id === opening.current) return;
      opening.current = id;
      const target = mine.data?.deliveries.find(row => row.id === id);
      if (target) setIntent({scope, id, title: practiceHeading(target)});
      setParams(
        (previous) => {
          const next = courseParams(resumeFrom ? new URLSearchParams(resumeFrom) : previous);
          if(resumeFrom)for(const key of ["connections","view"]){
            const value=previous.get(key);
            if(value)next.set(key,value);else next.delete(key);
          }
          next.set("task", id);
          if(next.has("receiptId")){
            next.delete("receiptId");
            next.delete("station");
          }
          return next;
        },
        { state: location.state },
      );
    },
    [activeId, location.state, setParams, mine.data, scope],
  );
  const recorded=useCallback(()=>setParams(previous=>{
    const next=new URLSearchParams(previous);
    clearAdvice(next);
    return next;
  },{replace:true,state:location.state}),[setParams,location.state]);
  const data = mapQuery.data;
  const grantedRevision = grants.reduce((latest, grant) =>
    grant.classId === here?.classId && grant.courseId === here.courseId
      ? Math.max(latest, grant.revision) : latest, 0);
  const practice = useMemo(
    () => here && data?.map ? studentPractice(data.map, here, rows, data.revision, grantedRevision) : null,
    [here, rows, data, grantedRevision],
  );

  const requested = activeId || practice?.byId.get(params.get("item") ?? "")?.deliveryId;
  const wasInTask = useRef(false);
  const reload = mine.reload;
  useEffect(() => {
    if (wasInTask.current && !requested) reload();
    wasInTask.current = !!requested;
  }, [requested, reload]);
  // Teachers can return work from another device, outside the classwork event channel.
  useEffect(() => {
    if (requested || !practice?.awaitingReview) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [requested, practice?.awaitingReview, reload]);

  const receipt = params.get("receipt");
  if (!params.has("receiptId") && receipt && activeId === deliveryId && mine.data && !here) {
    return <ReceiptHistory key={owner+receipt} owner={owner} submissionId={receipt} expectedDelivery={deliveryId}/>;
  }
  const editionChanged = here && !params.has("nextRound") && params.has("edition") &&
    (params.getAll("edition").length !== 1 || params.get("edition") !== String(here.revision));
  if (!here || !data?.map || !practice || data.revision!==here.revision || editionChanged) {
    const status = mapQuery.status ?? mine.status;
    const error = status===403 ? "当前没有访问这门班级课程的权限。" :
      status===409 ? "课程或发放版本已变化，请重试以核对最新版本。" :
      mapQuery.error || mine.error ||
      (mine.data && !here ? "这门班级课程已不可访问。" :
        editionChanged || here && data && here.revision!==data.revision ? "此课程版本已不可访问。" : "");
    if (taskRoute && !error && !receipt) {
      const label = intent?.scope === scope && intent.id === taskRoute ? intent.title : data?.map?.title;
      return <ClassReadState title={label} loading="正在读取任务…" backLabel="返回课程" onBack={closeTask}/>;
    }
    return <ClassReadState title={error ? undefined : here?.courseTitle ?? data?.map?.title} loading="正在读取课程…" error={error}
      backLabel={"返回"+entry.label} onBack={() => navigate(entry.returnTo)}
      onRetry={editionChanged ? undefined : ()=>{mine.reload();mapQuery.reload();}}/>;
  }

  const { byTask, scoped, earlier, byId } = practice;
  const versions = studentCourseVersions(scoped, grants.filter(row => row.classId === here.classId && row.courseId === here.courseId));
  const grant = grants.find(row => row.classId === here.classId && row.courseId === here.courseId && row.revision === here.revision);
  const showPoints = !!grant;
  const recommendation=grant && grant.revision===grantedRevision && data.nextPractice?.accessId===grant.id &&
    data.nextPractice.revision===grant.revision && data.nextPractice.classId===grant.classId &&
    data.nextPractice.courseId===grant.courseId && byId.get(data.nextPractice.taskId)?.deliveryId===data.nextPractice.deliveryId ? data.nextPractice : undefined;
  const study=grant && classStudyPlan(owner,grant,data,practice,preview,recommendation);
  const taskStates=study?.taskStates;
  const independent=study?.independent ?? new Map<string,PrivatePractice>();
  const source=grant && preview?.milestones;
  const relations=relationView(data.map,grant && source?.read(grant.courseId,grant.revision,grant.classId),
    grant && source?.progress(grant.courseId,grant.revision,grant.classId),{...relationLayer,states:taskStates});
  const showProgress=showPoints && relationLayer.progress && view==="tree";
  const selection=courseLocation(data.map,params);
  const point=showPoints?selection.point:undefined;
  const originalReceipt=params.get("receiptId");
  const originalTask=params.get("station")?.replace(/^assignment:/,"");
  if(originalReceipt!==null && (!originalReceipt || !originalTask || !point || !("taskId" in here) ||
    params.get("point")!==point.id || params.get("station")!=="assignment:"+here.taskId ||
    ["point","chapter","station","lesson","position","task","receipt","receiptId"].some(key=>params.getAll(key).length>1) ||
    (requested && (requested!==deliveryId || receipt!==originalReceipt))))
    return <main className="cw-page"><p role="alert">无法在当前位置查看指定提交。</p>
      <button onClick={()=>navigate(entry.returnTo)}>返回{entry.label}</button></main>;
  // Only merge a recommendation into the task list when it opens the exact same issue and placement.
  const placement = selection.selected;
  const listedNext = recommendation && !originalReceipt && placement && point &&
    recommendation.pointId === point.id && point.tasks.some(task => task.id === recommendation.taskId) &&
    recommendation.places.some(place => matchesLocation(place,placement)) &&
    scoped.some(row => row.id === recommendation.deliveryId && row.roundId === recommendation.roundId &&
      row.taskId === recommendation.taskId && row.revision === recommendation.revision &&
      row.classId === recommendation.classId && row.courseId === recommendation.courseId &&
      byId.get(row.taskId)?.deliveryId === row.id) ? recommendation : undefined;
  if(listedNext && view==="tree") taskStates?.set(listedNext.taskId,"下一步 · "+listedNext.action);
  if(originalTask && originalReceipt)taskStates?.set(originalTask,"查看指定提交");
  // On older authorized maps a point can have pending work alongside a
  // runnable step. Prefer the issued action decision whenever it is present.
  const waits = data.waits ?? Object.fromEntries([
    ...(data.courseStatus ? [] : [
      ...(data.pending ?? []).map(id => [id, "issue"] as const),
      ...(data.awaitingReview ?? []).map(id => [id, "review"] as const),
    ]),
    ...(data.blocked ?? []).map(id => [id, "prerequisite"] as const),
  ]);
  const prerequisiteBlocked=!!point && (waits[point.id]==="prerequisite" || data.blocked?.includes(point.id));
  if(prerequisiteBlocked && point && taskStates){
    for(const task of point.tasks)if(taskStates.has(task.id) && !byTask.get(task.id)?.[0]?.latest)
      taskStates.set(task.id,waitLabel.prerequisite);
  }
  const authorizedMap=data.map;
  function inspectPoint(id?: string,place?:ChapterLocation,milestone?:string) {
    const next = new URLSearchParams(relationLayer.params);
    if(showProgress && id && !milestone){
      next.delete("connections");
      next.delete("chain");
    }
    selectPlacement(next,authorizedMap,id,place,milestone);
    next.delete("focus");
    next.delete("station");
    next.delete("receiptId");
    next.delete("node");
    setParams(next, { state: location.state });
  }
  const checking=!!(mine.checking || mapQuery.checking);
  const active = scoped.find(row => row.id === requested);
  const resume=lastVisit?.scope===scope && !activeId && !originalReceipt && !checking
    ? scoped.find(row=>row.id===lastVisit.id && row.revision===here.revision):undefined;
  const resumeRestricted=resume && data.map.chapters.some(ch=>ch.nodes.some(node=>
    (waits[node.id]==="prerequisite" || data.blocked?.includes(node.id)) && node.tasks.some(t=>t.id===resume.taskId)));
  const advice=params.has("nextRound");
  const same=!!grant && grant.id===deliveryId && grant.revision===grantedRevision && !!active &&
    byId.get(active.taskId)?.deliveryId===active.id && sameClassTarget(params,grant,active);
  const current=same && matchesRecommendation(params,grant,active,data.nextPractice);
  const reselect=()=>navigate("/classwork/"+encodeURIComponent(deliveryId)+"/course",{replace:true,state:location.state});
  function openTask(taskId: string, at=selection.selected) {
    if(originalReceipt && taskId===originalTask){
      const next=courseParams(params);
      next.set("task",deliveryId);
      next.set("receipt",originalReceipt);
      setParams(next,{state:location.state});
      return;
    }
    const step = byId.get(taskId);
    const personal = independent.get(taskId);
    const origin=courseParams(params);
    if(at && at.viewId!==selection.selected?.viewId)selectPlacement(origin,authorizedMap,at.node.id,at);
    if (study && at && (step || personal) && step?.status!=="done" && !originalReceipt)
      study.remember({point:at.viewId,activity:"task",id:taskId,binding:step?.deliveryId??taskId});
    if (step) openDelivery(step.deliveryId,origin.toString());
    else if (personal && here && !opening.current) {
      opening.current = taskId;
      setIntent({scope, id: taskId, title: practiceHeading({...here, title: personal.task.title})});
      const next = origin;
      next.set("item", taskId);
      setParams(next, { state: location.state });
    }
  }
  function changeVersion(revision: number) {
    const target = versions.find((version) => version.revision === revision);
    if (!target || target.revision === here!.revision) return;
    const next = new URLSearchParams({view: view === "route" ? "route" : "course"});
    if (showProgress) next.set("connections", "milestones");
    navigate(`/classwork/${target.deliveryId}/course?${next}`, { state: location.state });
  }
  function sourceReturn() {
    const state=location.state;
    if (!state?.materialSource || state.materialSource!==activeId || typeof state.returnTo!=="string")return;
    // Navigation only. The destination resolves its own authorized delivery and edition.
    if (!/^\/classwork\/[^/?#\\]+\/course\?/.test(state.returnTo))return;
    const target=new URL(state.returnTo,window.location.origin);
    const task=target.searchParams.get("task");
    if(task && task!==activeId)return {to:state.returnTo,state:{...state.returnState,materialsFor:task}};
  }
  function closeTask(event?: React.MouseEvent) {
    if (!acceptBack(event)) return;
    const origin=sourceReturn();
    if(origin){navigate(origin.to,{replace:true,state:origin.state});return;}
    setParams(courseParams(params),{replace:true,state:location.state});
  }

  const item = params.get("item");
  const selectedTask = active?.taskId ?? item;
  const places = selectedTask && showPoints && (!active || active.revision === grant.revision)
    ? coursePlacements(data.map).filter(place => place.node.tasks.some(task => task.id === selectedTask)) : [];
  const place = places.find(place => place.viewId === selection.selected?.viewId) ?? (places.length === 1 ? places[0] : undefined);
  const position = (place ? [place] : places).map(p => practicePosition(p, p.node.title));

  const course = active ?? here;
  const assistant = registerAssistant && <EduFlowAssistant
    contextLabel={[course.className, "v" + course.revision, course.courseTitle].filter(Boolean).join(" · ")}
    context={{ ...fallbackAssistantContext(location.pathname, coursePreviewEnabled ? location.search : undefined),
      userRole: session.role, capabilities: session.capabilities }}
  />;

  if (preview && item !== null && !requested && !advice) {
    const personal = independent.get(item);
    if (!personal || !grant || !place || selection.missing || (point && point.id !== place.node.id) ||
        params.getAll("item").length !== 1 || params.has("task") || receipt || originalReceipt)
      return <ClassReadState loading="" error="此实践未开放，或所在学习点已变更。" onBack={closeTask} backLabel="返回课程" />;
    return <Suspense fallback={<ClassReadState title={practiceHeading({...here, title: personal.task.title})} loading="正在读取任务…" backLabel="返回课程" onBack={closeTask}/>}>
      {assistant}
      <TaskAccessCheck checking={checking}>
        <PracticePreview key={JSON.stringify([owner, grant.id, grant.revision, item])} practice={personal}
          draftKey={privateDraftKey(owner,grant.courseId,grant.revision,item,grant.id)}
          position={position} className={grant.className} close={closeTask}
          blocked={waits[place.node.id]==="prerequisite" || data.blocked?.includes(place.node.id) ? "请先完成本学习点的前置要求。" : undefined} />
      </TaskAccessCheck>
    </Suspense>;
  }

  const trialId=params.get("exercise");
  const trialPath=study?.paths.find(p=>p.id===trialId && p.pointId===point?.id && p.available);
  const trial=!prerequisiteBlocked && trialPath?.trial;
  function closeTrial(){
    if(location.state?.sampleTrial)navigate(-1);
    else {const next=new URLSearchParams(params);next.delete("exercise");setParams(next,{replace:true,state:location.state});}
  }
  function startTrial(id:string,at=selection.selected) {
    const path=study?.paths.find(p=>p.id===id && p.pointId===at?.node.id && p.trial);
    if(!path || !at || !study || checking || opening.current)return;
    opening.current=id;
    const next=new URLSearchParams(params);
    selectPlacement(next,authorizedMap,at.node.id,at);
    next.set("exercise",path.id);
    study.remember({point:at.viewId,activity:"exercise",id:path.id,binding:String(path.revision)});
    setParams(next,{state:{...location.state,sampleTrial:true}});
  }
  return (
    <>
      {trial && trialPath && study && point && trial.knowledgeId===point.id && <Suspense fallback={<p role="status">正在打开练习…</p>}>
        <ExerciseTrial key={study.draftFor(point.id,trialPath.id,trialPath.revision)} path={trial} student back={closeTrial}
          sessionDraft={{draft:study.draftFor(point.id,trialPath.id,trialPath.revision),finish:()=>{study.remember();closeTrial();}}}/>
      </Suspense>}
      {(!trial||trial.knowledgeId!==point?.id)&&assistant}
      {!requested && !advice && (
        <main className="cw-page cw-course cw-class-course" aria-busy={checking}
          onClickCapture={checking ? pauseCourseAction : undefined}
          onSubmitCapture={checking ? pauseCourseAction : undefined}>
          <ClassCourseCanvas
            courseId={here.courseId}
            sceneKey={showPoints ? courseSceneKey(owner,here.courseId,data.revision,deliveryId) : undefined}
            key={here.id}
            studentView={showPoints} waits={waits}
            receiptCounts={showPoints && practice.total ? {
              submitted:practice.submitted,accepted:practice.accepted,total:practice.total,
            } : undefined}
            milestones={relations} progress={showProgress}
            learning={showPoints ? new Set(data.learning) : undefined}
            optional={showPoints ? new Set(data.optional) : undefined}
            learned={showPoints ? new Set(data.learned) : undefined}
            practicePlan={showPoints ? undefined : practice}
            study={study && {points:study.points,current:study.current?.id,label:study.resumeLabel,resume:()=>{
              const step=study.current;
              if(!step || checking)return;
              if(study.exercise)startTrial(study.exercise.id,step.place);
              else if(study.practiceId && study.taskAt(step,study.practiceId))openTask(study.practiceId,step.place);
              else inspectPoint(step.nodeId,step.place);
            }}}
            listedNext={listedNext?.taskId}
            nextPractice={recommendation && <PracticeRouteNext
              next={{...recommendation,title:byId.get(recommendation.taskId)?.title ?? recommendation.title,links:classNextLinks(recommendation,selection.selected)}}
              destination={link=>({to:link.path+"&view=route",state:location.state})}/>}
            taskStates={taskStates}
            nodeDetail={showPoints && (selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading milestones={relations.cards} chapterId={selection.chapterId} lessonTitle={selection.selected?.lessonTitle} map={data.map} node={point} openNode={inspectPoint} listedNext={view==="tree"?listedNext?.taskId:undefined}
              restricted={view==="route" && prerequisiteBlocked}
              taskAction={view==="route" && !originalReceipt && selection.selected?.viewId===study?.current?.id ? study?.taskAction : undefined}
              progressView={showProgress?{relations,trace:relationLayer.trace,restricted:prerequisiteBlocked}:undefined}
              taskTitles={new Map([...byId].map(([id,step])=>[id,step.title]))}
              independent={independent} taskStates={taskStates} openTask={openTask} progress={[classPointLabel(data,point.id),pointTimeLabel(data.times?.[point.id])].filter(Boolean).join(" · ")}
              notices={<>
              {prerequisiteBlocked && (grant?.externalBlocks?.includes(point.id)
                ? <><p>请先完成本课程以外的必修前置学习。</p>
                  {atlasEnabled ? <Link className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32"
                    to={archiveHref({focus:`knowledge:${point.id}`})}>在地图中查看关联知识</Link>
                    : <p>请联系教师确认前置学习的位置。</p>}</>
                : <p>请先完成课程中要求的前置学习点。</p>)}
              {data.pending?.includes(point.id) && <p>本学习点还有必修任务待发放。</p>}
              {data.awaitingReview?.includes(point.id) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
              {data.optional?.includes(point.id) && <p>选学，不计入课程完成进度。</p>}
              </>}
              activities={grant && study?.paths.some(p=>p.pointId===point.id) && <section><h3>小练习</h3>{study.paths.filter(path=>path.pointId===point.id).map(path=>{
                return <CourseExercise key={path.id} title={path.title ?? "小练习"} added={!!path.sourceCourseId}
                  questions={path.count} action={view==="route" && study.exercise?.id===path.id && selection.selected?.viewId===study.current?.id?"继续练习":undefined}
                  required={path.required} done={path.completedAt!==undefined} started={!!path.started}
                  reason={!path.available?"课程固定的小练习版本暂不可用，请联系教师核对。":
                    prerequisiteBlocked?"请先完成前置要求。":undefined} onOpen={()=>{
                    if(path.trial){startTrial(path.id);return;}
                    const entry=createMicroLearningNavigation(point.id,{pathId:path.id,courseId:grant.courseId,classAccessId:grant.id,revision:path.revision,returnTo:location.pathname+location.search+location.hash});
                    navigate(entry.to,{state:{...entry.state,learningOrigin:learningOrigin(entry.state.returnTo),returnState:location.state?.courseEntry ? {courseEntry:location.state.courseEntry} : undefined,reviewPathId:path.completedAt!==undefined ? path.id : undefined}});
                  }}/>;
              })}</section>}
              readingConfirmation={grant ? <ReadingConfirmation key={JSON.stringify([grant.id,point.id])}
                accessId={grant.id} pointId={point.id} minimum={point.minimumReadingSeconds??0}
                locked={!!prerequisiteBlocked} done={grant.readings?.[point.id]!==undefined}/> : undefined}/> }
            memory={memory}
            map={data.map}
            placement={showPoints?selection.selected:undefined} selected={point?.id ?? ""}
            inspect={(id, task, milestone,place) => { if (task && !milestone) openTask(task); else if (showPoints) inspectPoint(id,place,task); }}
            close={() => { if (showPoints) inspectPoint(); }}
            backLabel={entry.label}
            backTo={entry.returnTo}
            back={() => navigate(entry.returnTo)}
            relationControl={showPoints && <RelationSwitch layer={relationLayer} relations={relations}/>}
            tools={
              <div className="cw-student-tools">
                {view==="tree" && resume && <Button size="32" className="cw-resume-task" title={resume.title}
                  onClick={()=>openDelivery(resume.id,lastVisit?.search)}>
                  {resume.latest && resume.latest.status!=="needs_revision"?"查看作业":resume.started && !resumeRestricted?"继续作答":"返回任务"}
                </Button>}
                <label className="cw-class-version">
                  <span title={here.className}>{here.className}</span>
                  <b aria-hidden="true">v{here.revision}</b>
                  <ChevronDown size={14} aria-hidden/>
                  <select
                    value={here.revision}
                    onChange={(event) =>
                      changeVersion(Number(event.target.value))
                    }
                    aria-label="选择课程版本"
                    title={`${here.className} · v${here.revision}`}
                  >
                    {versions.map((version) => (
                      <option key={version.revision} value={version.revision}>
                        v{version.revision} ·{" "}
                        {new Date(version.deliveredAt).toLocaleDateString(
                          "zh-CN",
                        )}
                      </option>
                    ))}
                  </select>
                </label>
                {earlier.length ? (
                  <details className="cw-tool-menu cw-class-old">
                    <summary><span>历史任务 · {earlier.length}</span><ChevronDown size={14} aria-hidden /></summary>
                    <div>
                      {earlier.map((delivery) => (
                        <button
                          type="button"
                          key={delivery.id}
                          onClick={() => openDelivery(delivery.id)}
                        >
                          <span>{delivery.choiceLabel ?? delivery.title}</span>
                          <small>{roundLabel(delivery)} · {studentTaskStatus(delivery)}</small>
                        </button>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
            }
          />
        </main>
      )}
      {(requested || advice) && <PracticeEntry key={JSON.stringify([owner,deliveryId,requested])}
        advice={advice} same={same} current={current} receipt={active?.latest?.id} checking={checking}
        recorded={recorded} reselect={reselect}>
        {active ? (
          <Suspense fallback={<ClassReadState title={practiceHeading(active)} loading="正在读取任务…" backLabel="返回课程" onBack={closeTask}/>}>
            <RoundContext.Provider value={{items:byTask.get(active.taskId)??[], open:openDelivery, acceptBack, location:position,
              fromTask:!!sourceReturn(),showMaterials:location.state?.materialsFor===active.id}}>
            <TaskAccessCheck checking={checking}>
            <StudentTask
              key={JSON.stringify([owner,deliveryId,active.classId,active.courseId,active.taskId,active.id,active.roundId,active.revision])}
              owner={owner}
              deliveryId={active.id}
              close={closeTask}
            />
            </TaskAccessCheck>
            </RoundContext.Provider>
          </Suspense>
        ) : (
          <main className="cw-page">
            <p role="alert">此任务不属于当前班级课程。</p>
            <button onClick={closeTask}>返回课程</button>
          </main>
        )}
      </PracticeEntry>}
    </>
  );
}

const ExerciseTrial=lazy(()=>import("../authoring/DraftMicroPreview").then(m=>({default:m.ExerciseTrial})));
