import { ClassReadState } from "./ClassReadState";
import { useActivationGuard } from "@/shared/ui/useActivationGuard";
import { courseSceneKey } from "../immersive/courseTransition";
import {PracticeRouteNext} from "../PracticeNextLinks";
import {classNextLinks,sameClassTarget,matchesRecommendation} from "./classNextPractice";
import type {ChapterLocation} from "@/shared/learning/courseLocations";
import {courseLocation,PlacementChoice,selectPlacement,RelationSwitch,relationView,useRelationLayer} from "./courseSurface";
import {applicationServices} from "@/app/services/applicationServices";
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
import { RoundContext, TaskAccessCheck } from "./TaskRound";
import { roundLabel, studentTaskStatus } from "./studentCourseTasks";
import "../pages/coursePage.css";
import "./classroom.css";
import "./classCourseExperience.css";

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
    outputs?:import("../learningPoints/outputConnections").OutputSummary;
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
  const openDelivery = useCallback(
    (id: string) => {
      if (id === activeId || id === opening.current) return;
      opening.current = id;
      setParams(
        (previous) => {
          const next = courseParams(previous);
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
    [activeId, location.state, setParams],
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
    return <ClassReadState title={here?.courseTitle} loading="正在读取课程…" error={error}
      backLabel={"返回"+entry.label} onBack={() => navigate(entry.returnTo)}
      onRetry={editionChanged ? undefined : ()=>{mine.reload();mapQuery.reload();}}/>;
  }

  const { byTask, scoped, onMap, byId } = practice;
  const versions = studentCourseVersions(scoped, grants.filter(row => row.classId === here.classId && row.courseId === here.courseId));
  const grant = grants.find(row => row.classId === here.classId && row.courseId === here.courseId && row.revision === here.revision);
  const showPoints = !!grant;
  const taskStates=showPoints ? new Map([...practice.byId].map(([id,step]) => [id, step.stateLabel ?? "待完成"])) : undefined;
  const summary=mapQuery.checking?undefined:data.outputs;
  const relations=relationView(data.map,summary);
  const issue=mapQuery.checking?"正在读取成果…":!summary?"无权读取或版本已变更":undefined;
  const outputView=showPoints && relationLayer.output && view==="tree";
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
  const recommendation=grant && grant.revision===grantedRevision && data.nextPractice?.accessId===grant.id &&
    data.nextPractice.revision===grant.revision?data.nextPractice:undefined;
  if(recommendation && recommendation.pointId===point?.id)
    taskStates?.set(recommendation.taskId,"下一步 · "+recommendation.action);
  if(originalTask && originalReceipt)taskStates?.set(originalTask,"查看指定提交");
  const prerequisiteBlocked=!!point && data.blocked?.includes(point.id);
  const authorizedMap=data.map;
  function inspectPoint(id?: string,place?:ChapterLocation) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      selectPlacement(next,authorizedMap,id,place);
      next.delete("focus");
      next.delete("station");
      next.delete("receiptId");
      next.delete("node");
      return next;
    }, { state: location.state });
  }
  const checking=!!(mine.checking || mapQuery.checking);
  const active = scoped.find(row => row.id === requested);
  const advice=params.has("nextRound");
  const same=!!grant && grant.id===deliveryId && grant.revision===grantedRevision && !!active &&
    byId.get(active.taskId)?.deliveryId===active.id && sameClassTarget(params,grant,active);
  const current=same && matchesRecommendation(params,grant,active,data.nextPractice);
  const reselect=()=>navigate("/classwork/"+encodeURIComponent(deliveryId)+"/course",{replace:true,state:location.state});
  const earlier = [...byTask.values()]
    .filter((group) => !onMap.has(group[0].taskId))
    .flatMap((group) =>
      group.filter(
        (delivery, index) =>
          practice.carried.has(delivery.id) ||
          (index === 0 && !delivery.latest) ||
          delivery.latest?.status === "needs_revision",
      ),
    );
  function openTask(taskId: string) {
    if(originalReceipt && taskId===originalTask){
      const next=courseParams(params);
      next.set("task",deliveryId);
      next.set("receipt",originalReceipt);
      setParams(next,{state:location.state});
      return;
    }
    const step = byId.get(taskId);
    if (step) openDelivery(step.deliveryId);
  }
  function changeVersion(revision: number) {
    const target = versions.find((version) => version.revision === revision);
    if (!target || target.revision === here!.revision) return;
    navigate(
      `/classwork/${target.deliveryId}/course${view === "route" ? "?view=route" : "?view=course"}`,
      { state: location.state },
    );
  }
  function closeTask(event?: React.MouseEvent) {
    if (!acceptBack(event)) return;
    setParams(courseParams(params),{replace:true,state:location.state});
  }

  return (
    <>
      {!requested && !advice && (
        <main className="cw-page cw-course cw-class-course" aria-busy={checking}
          onClickCapture={checking ? pauseCourseAction : undefined}
          onSubmitCapture={checking ? pauseCourseAction : undefined}>
          <ClassCourseCanvas
            courseId={here.courseId}
            sceneKey={showPoints ? courseSceneKey(owner,here.courseId,data.revision,deliveryId) : undefined}
            key={here.id}
            studentView={showPoints} waits={data.waits??{}}
            receiptCounts={showPoints && practice.total ? {
              submitted:practice.submitted,accepted:practice.accepted,total:practice.total,
            } : undefined}
            connections={outputView ? relations.links : undefined} outputCounts={showPoints?relations.counts:undefined}
            learning={showPoints ? new Set(data.learning) : undefined}
            optional={showPoints ? new Set(data.optional) : undefined}
            learned={showPoints ? new Set(data.learned) : undefined}
            practicePlan={showPoints ? undefined : practice}
            nextPractice={recommendation && <PracticeRouteNext
              next={{...recommendation,title:byId.get(recommendation.taskId)?.title ?? recommendation.title,links:classNextLinks(recommendation,selection.selected)}}
              destination={link=>({to:link.path+"&view=route",state:location.state})}/>}
            taskStates={taskStates}
            nodeDetail={showPoints && (selection.choices.length>0 || selection.missing) ? <PlacementChoice selection={selection}/> : point && <CourseNodeReading chapterId={selection.chapterId} lessonTitle={selection.selected?.lessonTitle} map={data.map} node={point} openNode={inspectPoint}
              outputs={outputView?{relations,issue,inspect:inspectPoint,focus:relationLayer.focus}:undefined}
              taskTitles={new Map([...byId].map(([id,step])=>[id,step.title]))}
              taskStates={taskStates} openTask={openTask} progress={[classPointLabel(data,point.id),pointTimeLabel(data.times?.[point.id])].filter(Boolean).join(" · ")}
              notices={<>
              {prerequisiteBlocked && <p>{grant?.externalBlocks?.includes(point.id)
                ? "请先在地图中完成本课程以外的必修前置学习。"
                : "请先完成课程中要求的前置学习点。"}</p>}
              {data.pending?.includes(point.id) && <p>本学习点还有必修任务待发放。</p>}
              {data.awaitingReview?.includes(point.id) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
              {data.optional?.includes(point.id) && <p>选学，不计入课程完成进度。</p>}
              </>}
              activities={grant?.micro?.filter(path=>path.pointId===point.id).map(path=>{
                return <CourseExercise key={path.id} title={path.title ?? "小练习"} added={!!path.sourceCourseId}
                  required={path.required} done={path.completedAt!==undefined} started={!!path.started}
                  reason={!path.available?"课程固定的小练习版本暂不可用，请联系教师核对。":
                    prerequisiteBlocked?"请先完成前置要求。":undefined} onOpen={()=>{
                    const entry=createMicroLearningNavigation(point.id,{pathId:path.id,courseId:grant.courseId,classAccessId:grant.id,revision:path.revision,returnTo:location.pathname+location.search+location.hash});
                    navigate(entry.to,{state:{...entry.state,returnState:location.state?.courseEntry ? {courseEntry:location.state.courseEntry} : undefined,reviewPathId:path.completedAt!==undefined ? path.id : undefined}});
                  }}/>;
              })}
              readingConfirmation={grant ? <ReadingConfirmation key={JSON.stringify([grant.id,point.id])}
                accessId={grant.id} pointId={point.id} minimum={point.minimumReadingSeconds??0}
                locked={!!prerequisiteBlocked} done={grant.readings?.[point.id]!==undefined}/> : undefined}/> }
            memory={memory}
            map={data.map}
            placement={showPoints?selection.selected:undefined} selected={point?.id ?? ""}
            inspect={(id, task, _,place) => { if (task) openTask(task); else if (showPoints) inspectPoint(id,place); }}
            close={() => { if (showPoints) inspectPoint(); }}
            backLabel={entry.label}
            backTo={entry.returnTo}
            back={() => navigate(entry.returnTo)}
            relationControl={showPoints && <RelationSwitch layer={relationLayer} relations={relations} map={data.map}
              inspect={inspectPoint} issue={issue} retry={!summary && !mapQuery.checking?mapQuery.reload:undefined}/>}
            tools={
              <div className="cw-header-actions cw-class-actions">
                <label className="cw-class-version">
                  <span>课程版本</span>
                  <select
                    value={here.revision}
                    onChange={(event) =>
                      changeVersion(Number(event.target.value))
                    }
                    aria-label="选择课程版本"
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
                <small>{here.className}</small>
                {earlier.length ? (
                  <details className="cw-class-old">
                    <summary>旧任务 · {earlier.length}</summary>
                    <div>
                      {earlier.map((delivery) => (
                        <button
                          type="button"
                          key={delivery.id}
                          onClick={() => openDelivery(delivery.id)}
                        >
                          {delivery.choiceLabel ?? delivery.title} · {studentTaskStatus(delivery)} · {roundLabel(delivery)}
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
          <Suspense fallback={<ClassReadState loading="正在打开课程任务…" backLabel="返回课程" onBack={closeTask}/>}>
            <RoundContext.Provider value={{items:byTask.get(active.taskId)??[], open:openDelivery, acceptBack}}>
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
