import { createMicroLearningNavigation } from "@/features/learning/micro/microLearning";
import type { CourseAccess } from "./courseRelease";
import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import type { MockSession } from "@/features/auth/types";
import { ClassCourseCanvas } from "./ClassCourseCanvas";
import { courseViewState, panelParams, type EditorView } from "./editorView";
import { studentPractice } from "./studentPractice";
import { resolveCourseEntry } from "../pages/courseEntry";

import { classRequest, useClassData } from "./client";
import { studentCourseVersions } from "./courseCatalog";
import type { ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";
import { RoundContext } from "./TaskRound";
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
  const [saving,setSaving]=useState(false);
  const [readingError,setReadingError]=useState<{id:string;message:string}>();
  const { deliveryId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const memory = useMemo<EditorView>(() => ({}), [deliveryId]);
  const activeId = params.get("task");
  const view = courseViewState(params, "tree");
  const mapQuery = useClassData<{
    connections?:import("../learningPoints/outputConnections").OutputConnection[];
    map: ClassCourseMap;
    learned?: string[];
    learning?: string[];
    pending?: string[];
    blocked?:string[];
    awaitingReview?: string[];
    optional?: string[];
    revision: number;
  }>("course-map", { id: deliveryId }, 0, true, owner);
  const mine = useClassData<{ deliveries: StudentDelivery[]; access?: CourseAccess[] }>(
    "mine",
    {},
    0,
    true,
    owner,
  );
  const rows = mine.data?.deliveries ?? [];
  const grants = mine.data?.access ?? [];
  const here = rows.find((delivery) => delivery.id === deliveryId) ?? grants.find(grant => grant.id === deliveryId);
  const entry = useMemo(() => classroomEntry(location.state), [location.state]);
  const openDelivery = useCallback(
    (id: string) => {
      setParams(
        (previous) => {
          const next = panelParams(previous);
          next.delete("anchor");
          next.delete("layer");
          next.set("task", id);
          return next;
        },
        { state: location.state },
      );
    },
    [location.state, setParams],
  );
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
  if (receipt && activeId === deliveryId && mine.data && !here) {
    return <ReceiptHistory key={owner+receipt} owner={owner} submissionId={receipt} expectedDelivery={deliveryId}/>;
  }
  if (!here || !data?.map || !practice) {
    const error = mapQuery.error || mine.error ||
      (mine.data && !here ? "这门班级课程已不可访问。" : "");
    return (
      <main className="cw-page">
        <button onClick={() => navigate(entry.returnTo)}>
          返回{entry.label}
        </button>
        <p role={error ? "alert" : "status"}>{error || "正在读取课程…"}</p>
      </main>
    );
  }

  const { byTask, scoped, onMap, byId } = practice;
  const versions = studentCourseVersions(scoped, grants.filter(row => row.classId === here.classId && row.courseId === here.courseId));
  const grant = grants.find(row => row.classId === here.classId && row.courseId === here.courseId && row.revision === here.revision);
  const showPoints = !!grant;
  const outputView=showPoints && params.get("connections")==="output" && view==="tree";
  const taskNames=new Map(data.map.chapters.flatMap(ch=>ch.nodes.flatMap(n=>n.tasks.map(t=>[t.id,t.title] as const))));
  const point = showPoints ? data.map.chapters.flatMap(ch => ch.nodes).find(n => n.id === (params.get("point")??params.get("focus"))) : undefined;
  const prerequisiteBlocked=!!point && data.blocked?.includes(point.id);
  function inspectPoint(id?: string) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (id) next.set("point", id);
      else next.delete("point");
      next.delete("focus");
      return next;
    }, { state: location.state });
  }
  const active = scoped.find(row => row.id === requested);
  const earlier = [...byTask.values()]
    .filter((group) => !onMap.has(group[0].taskId))
    .flatMap((group) =>
      group.filter(
        (delivery, index) =>
          (index === 0 && !delivery.latest) ||
          delivery.latest?.status === "needs_revision",
      ),
    );
  function openTask(taskId: string) {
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
  function closeTask() {
    const next = panelParams(params);
    next.delete("layer");
    next.delete("anchor");
    if (active && byId.has(active.taskId)) next.set("station", active.taskId);
    const target = versions[0]?.deliveryId ?? deliveryId;
    navigate({ pathname: "/classwork/" + target + "/course", search: next.toString() },
      { replace: true, state: location.state });
  }

  return (
    <>
      {!requested && (
        <main className="cw-page cw-course cw-class-course">
          <ClassCourseCanvas
            courseId={here.courseId}
            key={here.id}
            studentView={showPoints}
            connections={outputView ? data.connections ?? [] : undefined}
            learning={showPoints ? new Set(data.learning) : undefined}
            optional={showPoints ? new Set(data.optional) : undefined}
            learned={showPoints ? new Set(data.learned) : undefined}
            practicePlan={showPoints ? undefined : practice}
            taskStates={showPoints ? new Map(practice.steps.map(step => [step.taskId, step.stateLabel ?? "待完成"])) : undefined}
            nodeDetail={point && <>
              <h2>{point.title}</h2>
              {outputView && data.connections?.filter(link=>link.source===point.id || link.target===point.id).map(link=>
                <p key={JSON.stringify(link)}>{taskNames.get(link.sourceTask)} → {taskNames.get(link.targetTask)} · {
                  link.basis==="text"?"文字引用":link.basis==="local_run"?"本机运行记录":"工作流副本"}</p>)}
              {prerequisiteBlocked && <p>{grant?.externalBlocks?.includes(point.id)
                ? "请先在地图中完成本课程以外的必修前置学习。"
                : "请先完成课程中要求的前置学习点。"}</p>}
              {data.pending?.includes(point.id) && <p>本学习点还有必修任务待发放。</p>}
              {data.awaitingReview?.includes(point.id) && <p>已提交实践，需评价通过后才能完成本学习点。</p>}
              {data.optional?.includes(point.id) && <p>选学，不计入课程完成进度。</p>}
              {point.content && <p className="ct-read">{point.content}</p>}
              {grant?.micro?.filter(path=>path.pointId===point.id).map(path=>{
                const action=path.completedAt!==undefined ? "已完成" : path.started ? "继续学习" : "开始学习";
                return <div key={path.id}>
                  <button disabled={prerequisiteBlocked || !path.available} onClick={()=>{
                    const entry=createMicroLearningNavigation(point.id,{pathId:path.id,standalone:true,revision:path.revision,returnTo:location.pathname+location.search});
                    navigate(entry.to,{state:{...entry.state,reviewPathId:path.completedAt!==undefined ? path.id : undefined}});
                  }}>{path.title} · {path.required?"必修":"选学"} · {action}</button>
                  {!path.available && <p>课程固定的微学习版本暂不可用，请联系教师核对。</p>}
                </div>;
              })}
              {point.readingRequired && grant && <>
                <button disabled={prerequisiteBlocked || saving || grant.readings?.[point.id]!==undefined} onClick={async()=>{
                  setSaving(true);
                  setReadingError(undefined);
                  try {
                    await classRequest("complete-reading",{},{accessId:grant.id,pointId:point.id});
                  } catch(error) {
                    setReadingError({id:point.id,message:(error as Error).message});
                  } finally {setSaving(false);}
                }}>{grant.readings?.[point.id]!==undefined?"已确认阅读":saving?"正在保存…":"确认已读完正文"}</button>
                {readingError?.id===point.id && <p role="alert">{readingError.message}</p>}
              </>}
              {point.materials.map(material => <details key={material.id}>
                <summary>{material.title}</summary><p className="ct-read">{material.content}</p>
              </details>)}
              {point.tasks.map(task => <button key={task.id} onClick={() => openTask(task.id)}>{task.title}{task.required && task.completionCriterion==="accepted" ? " · 需评价通过" : ""} · {byId.get(task.id)?.stateLabel ?? "待完成"}</button>)}
            </>}
            memory={memory}
            map={data.map}
            selected={point?.id ?? ""}
            inspect={(id, task) => { if (task) openTask(task); else if (showPoints) inspectPoint(id); }}
            close={() => { if (point) inspectPoint(); }}
            backLabel={entry.label}
            backTo={entry.returnTo}
            back={() => navigate(entry.returnTo)}
            tools={
              <div className="cw-header-actions cw-class-actions">
                {showPoints && view==="tree" && <button type="button" aria-pressed={outputView} onClick={()=>{
                  const next=new URLSearchParams(params);
                  if(outputView) next.delete("connections"); else next.set("connections","output");
                  setParams(next,{replace:true,state:location.state});
                }}>{outputView ? "返回学习关系" : "查看成果关系"}</button>}
                {outputView && <small role="status">{data.connections?.length ? data.connections.length+" 项成果引用" : "暂无已保存的成果引用"}</small>}
                <label className="cw-class-version">
                  课程版本{" "}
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
                          {delivery.title} · {studentTaskStatus(delivery)} · {roundLabel(delivery)}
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
      {requested &&
        (active ? (
          <Suspense fallback={<p role="status">正在打开课程任务…</p>}>
            <RoundContext.Provider value={{items:byTask.get(active.taskId)??[], open:openDelivery}}>
            <StudentTask
              key={active.id}
              owner={owner}
              deliveryId={active.id}
              close={closeTask}
            />
            </RoundContext.Provider>
          </Suspense>
        ) : (
          <main className="cw-page">
            <p role="alert">此任务不属于当前班级课程。</p>
            <button onClick={closeTask}>返回课程</button>
          </main>
        ))}
    </>
  );
}
