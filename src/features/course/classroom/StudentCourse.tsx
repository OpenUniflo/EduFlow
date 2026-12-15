import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useEffect,
  useState,
} from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import type { KnowledgeGraph } from "@/features/knowledge/types";
import type { UserKnowledgeStatus } from "@/features/profile/types";
import type { MockSession } from "@/features/auth/types";
import { ClassCourseCanvas } from "./ClassCourseCanvas";
import { CourseNodeReading, CourseTaskStop } from "./CourseNodeReading";
import { ClassroomTaskHistory } from "./ClassroomCourseDetail";
import { courseViewState, panelParams, type EditorView } from "./editorView";
import { applicationServices } from "@/app/services/applicationServices";
import { resolveCourseEntry } from "../pages/courseEntry";

import { useClassData } from "./client";
import {
  buildClassroomCourseSource,
  studentCourseVersions,
} from "./courseCatalog";
import type { ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";
import { RoundContext } from "./TaskRound";
import { courseTaskDeliveries, roundLabel, studentTaskStatus } from "./studentCourseTasks";
import "../pages/coursePage.css";
import "./classroom.css";
import "./classCourseExperience.css";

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
  const { deliveryId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const memory = useMemo<EditorView>(() => ({}), [deliveryId]);
  const [, updateEvidence] = useState(0);
  useEffect(
    () =>
      applicationServices.userKnowledgeRepository.subscribe(() =>
        updateEvidence((v) => v + 1),
      ),
    [],
  );
  const activeId = params.get("task");
  const view = courseViewState(params, params.has("focus") ? "tree" : "route");
  const mapQuery = useClassData<{
    map: ClassCourseMap;
    revision: number;
    learned?: string[];
    graph: KnowledgeGraph;
    statuses: { nodeId: string; status: UserKnowledgeStatus }[];
  }>("course-map", { id: deliveryId }, 0, true, owner);
  const mine = useClassData<{ deliveries: StudentDelivery[] }>(
    "mine",
    {},
    0,
    true,
    owner,
  );
  const rows = mine.data?.deliveries ?? [];
  const here = rows.find((delivery) => delivery.id === deliveryId);
  const entry = useMemo(() => classroomEntry(location.state), [location.state]);
  const openDelivery = useCallback(
    (id: string) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete("canvas");
          next.delete("receipt");
          next.set("task", id);
          return next;
        },
        { state: location.state },
      );
    },
    [location.state, setParams],
  );
  const source = useMemo(() => {
    if (
      !here ||
      !mapQuery.data?.map ||
      !mapQuery.data.graph ||
      !mapQuery.data.statuses
    )
      return null;
    return buildClassroomCourseSource({
      map: mapQuery.data.map,
      classId: here.classId,
      courseId: here.courseId,
      className: here.className,
      revision: mapQuery.data.revision,
      deliveryId: here.id,
      owner,
      graph: mapQuery.data.graph,
      statuses: mapQuery.data.statuses,
      deliveries: rows,
      openDelivery,
    });
  }, [here, mapQuery.data, openDelivery, owner, rows]);
  const classRows = useMemo(
    () =>
      here
        ? rows.filter(
            (delivery) =>
              delivery.classId === here.classId &&
              delivery.courseId === here.courseId,
          )
        : [],
    [here, rows],
  );
  const byTask = useMemo(
    () =>
      here
        ? courseTaskDeliveries(rows, here)
        : new Map<string, StudentDelivery[]>(),
    [here, rows],
  );
  const active = activeId
    ? rows.find(
        (delivery) =>
          delivery.id === activeId &&
          delivery.classId === here?.classId &&
          delivery.courseId === here?.courseId,
      )
    : undefined;

  const versions = useMemo(() => studentCourseVersions(classRows), [classRows]);

  if (!here || !mapQuery.data?.map || !source) {
    const error =
      mapQuery.error ||
      mine.error ||
      (mapQuery.data && (!mapQuery.data.graph || !mapQuery.data.statuses)
        ? "未能读取这个课程版本的知识点，请刷新重试。"
        : "") ||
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

  const map = mapQuery.data.map;
  const learned = source.learnedNodeIds;
  const learning = new Set(
    mapQuery.data.statuses
      .filter((row) => row.status === "learning")
      .map((row) => row.nodeId),
  );
  const nodes = map.chapters.flatMap((chapter) => chapter.nodes);
  const onMap = new Set(
    nodes.flatMap((node) => node.tasks.map((task) => task.id)),
  );
  const earlier = [...byTask.values()]
    .filter((group) => !onMap.has(group[0].taskId))
    .flatMap((group) =>
      group.filter(
        (delivery, index) =>
          (index === 0 && !delivery.latest) ||
          delivery.latest?.status === "needs_revision",
      ),
    );
  const taskStates = new Map<string, string>();
  for (const taskId of onMap) {
    const delivery = source.currentDelivery(taskId);
    if (delivery) taskStates.set(taskId, studentTaskStatus(delivery));
  }
  const focus = params.get("focus")?.replace(/^knowledge:/, "");
  const node = nodes.find((n) => n.id === (params.get("node") || focus));
  const taskId = params.get("item") ?? "";
  function inspect(id: string, task?: string, practice = false) {
    const next = panelParams(params);
    next.set("node", id);
    next.set("anchor", id);
    next.set("view", view === "route" ? "route" : "course");
    if (view === "tree") next.set("layer", practice ? "practice" : "knowledge");
    if (task) next.set("item", task);
    if (practice && !task) next.set("tasks", "1");
    setParams(next, { state: location.state });
  }
  function close() {
    const next = panelParams(params);
    if (node) next.set("anchor", node.id);
    if (!next.has("view") && view === "tree") next.set("view", "course");
    if (next.toString() !== params.toString())
      setParams(next, { replace: true, state: location.state });
  }
  const history = node && (
    <ClassroomTaskHistory
      deliveries={node.tasks
        .filter((t) => !taskId || t.id === taskId)
        .flatMap((t) =>
          source
            .deliveriesForTask(t.id)
            .filter((d) => d.id !== source.currentDelivery(t.id)?.id),
        )}
      onOpen={(d) => source.openTask(d.taskId, d.id)}
    />
  );
  const evidence =
    node &&
    applicationServices.userKnowledgeRepository
      .getUserKnowledge(owner)
      .find((record) => record.nodeId === node.id)?.evidence;
  const detail =
    node &&
    (taskId ? (
      <CourseTaskStop
        node={node}
        map={map}
        taskId={taskId}
        openNode={(id) => inspect(id)}
        openTask={() => source.openTask(taskId)}
        preview={false}
        taskStates={taskStates}
        previousTasks={history}
      />
    ) : (
      <>
        <CourseNodeReading
          node={node}
          map={map}
          taskStates={taskStates}
          previousTasks={history}
          tasksOnly={params.has("tasks")}
          openNode={(id) => inspect(id)}
          openTask={(id) => source.openTask(id)}
          progress={
            learned.has(node.id)
              ? "已学"
              : learning.has(node.id)
                ? "学习中"
                : "未开始"
          }
        />
        <section>
          <h3>我的学习证据</h3>
          {evidence?.length ? (
            <ul>
              {evidence.map((e) => (
                <li key={e.id}>
                  {e.label}
                  {e.createdAt &&
                    " · " + new Date(e.createdAt).toLocaleDateString("zh-CN")}
                </li>
              ))}
            </ul>
          ) : (
            <p>还没有学习记录。</p>
          )}
        </section>
      </>
    ));
  function changeVersion(revision: number) {
    const target = versions.find((version) => version.revision === revision);
    if (!target || target.revision === here!.revision) return;
    navigate(
      `/classwork/${target.deliveryId}/course${view === "route" ? "?view=route" : "?view=course"}`,
      { state: location.state },
    );
  }
  function closeTask() {
    if (versions[0] && versions[0].deliveryId !== deliveryId) {
      const next = new URLSearchParams(params);
      for (const key of ["task", "canvas", "receipt"]) next.delete(key);
      navigate({pathname:"/classwork/"+versions[0].deliveryId+"/course", search:next.toString()}, {replace:true,state:location.state});
      return;
    }
    setParams(
      (previous) => {
        const value = new URLSearchParams(previous);
        value.delete("task");
        value.delete("canvas");
        value.delete("receipt");
        return value;
      },
      { replace: true, state: location.state },
    );
  }

  return (
    <>
      {!activeId && (
        <main className="cw-page cw-course cw-class-course">
          <ClassCourseCanvas
            courseId={here.courseId}
            key={here.id}
            learner
            memory={memory}
            map={map}
            learned={learned}
            learning={learning}
            taskStates={taskStates}
            selected={node?.id ?? ""}
            selectedTask={taskId}
            inspect={inspect}
            close={close}
            nodeDetail={detail}
            backLabel={entry.label}
            backTo={entry.returnTo}
            back={() => navigate(entry.returnTo)}
            tools={
              <div className="cw-header-actions cw-class-actions">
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
      {activeId &&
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
