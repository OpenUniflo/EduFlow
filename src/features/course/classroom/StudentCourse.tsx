import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useEffect,
  useRef,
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

import { useClassData } from "./client";
import { studentCourseVersions } from "./courseCatalog";
import type { ClassCourseMap } from "./courseMap";
import type { StudentDelivery } from "./model";
import { RoundContext } from "./TaskRound";
import { roundLabel, studentTaskStatus } from "./studentCourseTasks";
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
  const activeId = params.get("task");
  const view = courseViewState(params, "tree");
  const mapQuery = useClassData<{
    map: ClassCourseMap;
    revision: number;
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
  const practice = useMemo(
    () => here && data?.map ? studentPractice(data.map, here, rows, data.revision) : null,
    [here, rows, data],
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
  const versions = studentCourseVersions(scoped);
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
            practicePlan={practice}
            memory={memory}
            map={data.map}
            selected=""
            inspect={(_, task) => { if (task) openTask(task); }}
            close={() => {}}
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
