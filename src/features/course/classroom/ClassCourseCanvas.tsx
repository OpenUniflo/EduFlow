import { IssuedTasks } from "../path/StudyRoad";
import { previewMicroChoices } from "../authoring/previewMicroChoices";
import { classPointSummary } from "./classStudyPlan";
import type { TrailPlan } from "../path/PointTrail";
import {selectPlacement} from "./courseSurface";
import type {CoursePlacement} from "./coursePlacements";
import type {ChapterLocation} from "@/shared/learning/courseLocations";
import {courseStops} from "./courseStops";
import {courseStatusLabel, type CourseWait} from "@/shared/learning/courseFrontier";
import { practiceLabel, pointLabel } from "./labels";
import type { StudentPractice } from "./studentPractice";
import {useCourseNavigation} from "../pages/useCourseNavigation";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CoursePageHeader } from "../pages/CoursePageHeader";
import "../pages/coursePage.css";
import "./classCourseScene.css";
import {
  lazy,
  Suspense,
  useCallback,
  useRef,
  useId,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { ClassTrail } from "./ClassTrail";
import { changeSurface, courseViewState, type EditorView } from "./editorView";
import { ChevronDown, Flag, Settings2, X, Files, Library, Plus } from "lucide-react";
import "./studioCanvas.css";
import "./unified.css";
const ClassCourseTree = lazy(() =>
  import("./ClassCourseTree").then((m) => ({ default: m.ClassCourseTree })),
);
const emptyIds: ReadonlySet<string> = new Set();
import type { ClassCourseMap } from "./courseMap";

export type MapEdit = {
  panel: string;
  openChapterIds?:readonly string[];
  saving: boolean;
  nameValue: string;
  changeName(value: string): void;
  naming: string | null;
  draggedTask: string;
  editName(id: string | null): void;
  renameChapter(id: string, title: string): void;
  addChapter(after?: string): void;
  removeChapter?: import("./ClassChapterTools").ChapterActions["removeChapter"];
  reorderChapter(id: string, before: string): void;
  linkDraft(task: string, node: string): void;
  addNode(chapter: string, before?: string): void;
  linkTools?:import("./MilestonePorts").LinkTools;
  addConnection(from: string, to: string, id?:string): void;
  connection?:import("./LearningOrder").Connection;
  move(node: string, chapter: string, before?: string): void;
  options: ReactNode;
  draftCount: number;
  resources(): void;
  drafts(): void;
};
export function ClassCourseCanvas({
  sceneKey,
  milestones,
  progress,
  map,
  courseId,
  designStatus,
  memory,
  back,
  cancelConnection,
  backTo,
  backLabel,
  edit,
  tools,
  relationControl,
  inspect,
  close,
  selected,
  placement,
  selectedTask,
  nextPractice,
  listedNext,
  study,
  exercises,
  practicePlan,
  receiptCounts,
  studentView = false,
  signedIn=true,
  waits,
  pending,
  nodeDetail,
  panelHeading,
  panelFooter,
  learning = emptyIds,
  learned = emptyIds,
  optional = emptyIds,
  taskStates,
}: {
  sceneKey?:string;
  milestones?:import("./courseSurface").Relations;
  progress?:boolean;
  map: ClassCourseMap;
  courseId: string;
  designStatus?: string;
  memory: EditorView;
  back?(): void;
  cancelConnection?: () => void;
  backTo: string;
  backLabel: string;
  edit?: MapEdit;
  tools?: ReactNode;
  relationControl?: ReactNode;
  placement?:CoursePlacement;
  inspect(id: string, task?: string, taskLayer?: boolean, place?:ChapterLocation): void;
  learning?: ReadonlySet<string>;
  learned?: ReadonlySet<string>;
  optional?: ReadonlySet<string>;
  taskStates?: ReadonlyMap<string, string>;
  close(): void;
  selected: string;
  selectedTask?: string;
  nextPractice?: ReactNode;
  listedNext?: string;
  pending?: ReactNode;
  study?: TrailPlan;
  exercises?: {
    paths: Parameters<typeof previewMicroChoices>[0];
    issued?: Parameters<typeof previewMicroChoices>[2];
  };
  practicePlan?: StudentPractice;
  receiptCounts?: {submitted:number;accepted:number;total:number};
  studentView?: boolean;
  signedIn?:boolean;
  waits?: Readonly<Record<string,CourseWait>>;
  nodeDetail?: ReactNode;
  panelHeading?: ReactNode;
  panelFooter?: ReactNode;
}) {
  const navigate = useNavigate();
  const learner = studentView || !!practicePlan;
  const pointsOnly=!practicePlan;
  const panelId=useId();
  const route=courseStops(map,learned,edit?"design":learner?"learner":"preview",taskStates,learning,true,optional,waits);
  const closeRef = useRef(close);
  closeRef.current = close;
  const opened = Boolean(nodeDetail);
  const origin = useRef<HTMLElement | null>(null);
  const headerActions = useRef<HTMLDivElement>(null);
  const openMenu = useCallback(() =>
    headerActions.current?.querySelector<HTMLDetailsElement>(".cw-tool-menu[open]"), []);
  const [collapsed, fold] = useState(false);
  const collapseButton = useRef<HTMLButtonElement>(null);
  const reopenButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  function toggleDetails() {
    restoreFocus.current = true;
    fold(value => !value);
  }
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    (collapsed ? reopenButton : collapseButton).current?.focus({ preventScroll: true });
  }, [collapsed]);
  const [currentParams] = useSearchParams();
  const [params, setParams] = useCourseNavigation(currentParams);
  const view = courseViewState(
    params,
    !learner && params.has("resume") ? (memory.view ?? "tree") : "tree",
  );
  const practice = !!practicePlan;
  const original = practicePlan ? params.get("station") ?? "" : selected || params.get("anchor") || "";
  const anchor=placement?.viewId??original;
  const taskAnchor = selectedTask || params.get("station");
  const focus = !pointsOnly && taskAnchor ? "assignment:" + taskAnchor : anchor;
  useLayoutEffect(() => {
    memory.view = view;
    memory.practice = practice;
    memory.focus = focus;
  }, [view, practice, memory, focus]);
  useLayoutEffect(() => {
    fold(false);
  }, [view, anchor, selectedTask, opened, memory]);
  function show(next: "tree" | "route") {
    if (next === view) return;
    cancelConnection?.();
    openMenu()?.removeAttribute("open");
    const nextParams = changeSurface(
      params,
      next,
      practice,
      original,
      taskAnchor || undefined,
    );
    if(edit?.panel==="node" && selected && !progress)nextParams.set("node",selected);
    if(placement && !edit)selectPlacement(nextParams,map,placement.node.id,placement);
    if (
      anchor &&
      next === "route" &&
      (opened || memory.focus !== memory.routeAnchor)
    )
      memory.scroll = undefined;
    if (view === "route") memory.routeAnchor = focus;
    setParams(nextParams);
  }
  useEffect(() => {
    if (!opened) return;
    origin.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    return () => {
      if (origin.current?.isConnected)
        origin.current.focus({ preventScroll: true });
    };
  }, [opened]);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const menu = openMenu();
      if (menu && !menu.contains(e.target as Node)) menu.open = false;
    };
    const key = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        document.querySelector('dialog[open],[aria-modal="true"]')
      )
        return;
      const menu = openMenu();
      if (menu) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      } else if (cancelConnection) cancelConnection();
      else if (opened) closeRef.current();
      else return;
      e.preventDefault();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [opened, cancelConnection, openMenu]);
  const nodes = map.chapters.flatMap((ch) => ch.nodes);
  const status=!edit && pointsOnly ? route.courseStatus : undefined;
  const total = practicePlan?.steps.length ?? status?.requiredCount ?? nodes.length;
  const completed = practicePlan?.completed ?? status?.completedCount ?? nodes.filter(node => learned.has(node.id)).length;
  const choose = (id: string, milestone?:string) => {
    if (collapsed) fold(false);
    const place=route.placements.find(row=>row.id===id);
    if(place)inspect(place.nodeId,milestone,!!milestone,place);
  };
  const current = practicePlan ? practicePlan.current : route.current;
  const next = learner && !edit && !(listedNext && opened) && (nextPractice || current || status && status.state !== "empty") ? (
    <div className="cw-route-next">
      <span><Flag size={14} aria-hidden />{status?.state === "complete" && !nextPractice ? "课程进度" : "下一步"}</span>
      {nextPractice ?? (current ? <>
        <strong>{current.title}</strong>
        {selected === current.nodeId && pointsOnly
          ? <small>当前学习点</small>
          : <button className="ct-next" onClick={() => inspect(current.nodeId, current.taskId, false, pointsOnly ? current : undefined)}>
            {current.taskId ? "查看任务" : current.stateLabel === "未开始" ? "开始学习" : "继续学习"}
          </button>}
      </> : status && <strong>{status.state === "complete" ? "已完成全部必修学习点" :
        status.state === "elective" ? "仅有选学内容，可自由选择" : "暂无可执行的步骤 · " + courseStatusLabel(status)}</strong>)}
    </div>
  ) : null;
  const actions = edit && {
    ...edit,
    create: edit.addChapter,
    editName: edit.editName,
    rename: edit.renameChapter,
    reorder: edit.reorderChapter,
    insert: edit.addNode,
    insertAt: (chapter: string) => edit.addNode(chapter),
    linkTask: (n: string, t: string) => edit.linkDraft(t, n),
  };
  return (
    <div
      className="cw-map ef-course-page ef-imm-page"
      data-view={view}
      data-role={learner ? "learner" : edit ? "design" : "preview"}
    >
      <div className="ef-course-page-header-region">
        <CoursePageHeader
          courseTitle={map.title}
          model={{
            chapterCount: practicePlan?.chapters.length ?? map.chapters.length,
            total,
            learned: completed,
            progress: total ? Math.round(100 * completed / total) : 0,
            currentChapter: null,
          }}
          authenticated={signedIn}
          taskProgress={!edit} practiceOnly={!!practicePlan} panelId={panelId}
          milestones={progress ? {count:milestones?.available ? milestones.visible.size : undefined} : undefined}
          courseStatus={status}
          receiptCounts={view==="tree" ? receiptCounts : undefined}
          designStatus={designStatus}
          actions={
            <div className="cw-header-actions" ref={headerActions}>
              {edit && (
                <div className="cw-dock-group">
                  <details className="cw-tool-menu">
                    <summary>
                      <Settings2 size={16} />
                      课程工具
                      <ChevronDown size={14} />
                    </summary>
                    <div
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("button,a"))
                          e.currentTarget
                            .closest("details")
                            ?.removeAttribute("open");
                      }}
                    >
                      <button onClick={edit.drafts}>
                        <Files size={16} />
                        草稿任务 · {edit.draftCount}
                      </button>
                      <button onClick={edit.resources}>
                        <Library size={16} />
                        课程材料
                      </button>
                      <button onClick={() => edit.addChapter()}>
                        <Plus size={16} />
                        新建章节
                      </button>
                      {edit.options}
                    </div>
                  </details>
                </div>
              )}
              {tools && <div className="cw-dock-group">{tools}</div>}
            </div>
          }
          view={view}
          backLabel={backLabel}
          onBack={back ?? (() => navigate(backTo))}
          onViewChange={show}
        />
      </div>
      <div
        id={panelId} role={practicePlan ? "region" : "tabpanel"} aria-labelledby={practicePlan ? undefined : panelId+"-"+view}
        className="cw-map-stage"
        data-detail={view === "tree" && opened && !collapsed}
      >
        {!practicePlan && view === "tree" && relationControl}
        {pending ||
          (practicePlan ? (
            <div className="ef-issued-scroll" role="region" aria-label="已发任务列表" tabIndex={0}><IssuedTasks items={practicePlan.steps} open={delivery=>{
              const task=practicePlan.steps.find(s=>s.deliveryId===delivery);
              if(task)inspect(task.nodeId,task.taskId);
            }}/></div>
          ) : status?.state==="empty" && !edit ? (
            <p className="cw-course-empty" role="status">当前范围暂无学习内容。</p>
          ) : !map.chapters.length ? (
            <div className="cw-course-empty">
              {edit ? (
                <button
                  className="cw-primary"
                  disabled={edit.saving}
                  onClick={() => edit.addChapter()}
                >
                  ＋ 添加第一章
                </button>
              ) : (
                <p>尚无章节</p>
              )}
            </div>
          ) : view === "tree" ? (
            <Suspense
              fallback={
                <p className="course-layout-status" role="status">
                  正在打开课程树…
                </p>
              }
            >
              <ClassCourseTree
                sceneKey={sceneKey}
                milestones={milestones} progress={progress}
                courseId={courseId}
                optional={optional}
                route={route}
                map={map}
                taskStates={taskStates}
                learned={learned}
                anchor={anchor}
                memory={memory}
                detailOpen={opened && !collapsed}
                choose={choose}
                close={close}
                chapterActions={actions}
              />
            </Suspense>
          ) : (
            <ClassTrail chapters={map.chapters} actions={actions} plan={study ?? {
              points:route.placements.map(step=>{
                const node=map.chapters.find(ch=>ch.id===step.chapterId)?.nodes.find(n=>n.id===step.nodeId);
                const group=exercises ? previewMicroChoices(exercises.paths,step.nodeId,exercises.issued)
                  .map(({path})=>({count:path?.units.reduce((n,u)=>n+u.steps.length,0)})) : [];
                const prior=waits?.[step.nodeId]==="prerequisite" &&
                  map.relations?.find(edge=>edge.target===step.nodeId && edge.strength==="hard");
                const name=prior && nodes.find(n=>n.id===prior.source)?.title;
                const reading=node?.readingRequired ? edit?"需确认阅读":"待确认阅读" : edit?"学习内容":undefined;
                return {...step,summary:name ? "先学「"+name+"」" : step.learned ? step.stateLabel :
                  classPointSummary(step,node?.tasks.length??0,group,reading)};
              }),
              current:route.current?.id, label:route.current && learning.has(route.current.nodeId)?"继续学习":"开始学习",resume:()=>{if(route.current)choose(route.current.id);}
            }} memory={memory} selected={anchor} focus={focus} open={choose} close={close}
              heading={panelHeading ?? (edit && <strong>{edit.panel==="task" ? practiceLabel :
                edit.panel==="node" ? pointLabel : "课程工具"}</strong>)}
              contentKey={edit ? JSON.stringify([edit.panel,selectedTask,anchor]) : anchor}
              detail={nodeDetail && <>{nodeDetail}{panelFooter}</>}/>
          ))}
        {view === "tree" && opened && collapsed && (
          <button ref={reopenButton} className="ct-reopen" onClick={toggleDetails}>
            展开详情
          </button>
        )}
        {view === "tree" && nodeDetail && (
          <aside aria-label="课程详情" className="cw-map-panel cw-card" inert={collapsed} aria-hidden={collapsed}>
            <header>
              {panelHeading ?? <span>
                {progress ? "里程碑进度" : selectedTask ? practiceLabel : selected ? studentView ? "学习点" : pointLabel : "课程工具"}
              </span>}
              <button ref={collapseButton} onClick={toggleDetails} aria-label="收起详情">
                <ChevronDown size={17} />
              </button>
              <button onClick={close} aria-label="关闭面板">
                <X size={17} />
              </button>
            </header>
            <div key={selectedTask || (progress && milestones?.selected) || anchor} className="cw-panel-content">
              {!progress && selected && next}
              {nodeDetail}
            </div>
            {panelFooter}
          </aside>
        )}
      </div>
    </div>
  );
}
