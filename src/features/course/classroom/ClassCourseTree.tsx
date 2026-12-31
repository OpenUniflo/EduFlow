import { pointLabel, practiceLabel } from "./labels";
import type { StudentPractice } from "./studentPractice";
import { cameraForViewport, type EditorView } from "./editorView";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SceneZoomToolbar } from "@/shared/scene/SceneZoomToolbar";
import { createPortal } from "react-dom";
import { BookOpen, Layers } from "lucide-react";
import { TiltedCourseStage } from "../immersive/TiltedCourseStage";
import type {
  CourseImmersiveStageHandle,
  StageChapter,
  StageNode,
} from "../immersive/CourseImmersiveStage";
import {connectionEdges,type OutputConnection} from "../learningPoints/outputConnections";
import { classPlane, classStructure, routeClassEdges } from "./classPlane";
import { ChapterCanvasTools, type ChapterActions } from "./ClassChapterTools";
import type { ClassCourseMap } from "./courseMap";
import "../immersive/immersive.css";
let graphics: boolean | undefined;
function hasGraphics() {
  if (graphics === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      graphics = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      graphics = false;
    }
  }
  return graphics;
}
export function ClassCourseTree(props: TreeProps) {
  const structure = props.practicePlan
    ? JSON.stringify({
        chapters: props.practicePlan.chapters.map(ch => ({
          id: ch.id, ids: ch.items.map(step => step.taskId),
        })),
        edges: [],
      })
    : classStructure(props.map);
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof classPlane>>>();
  const [attempt, retry] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    fail(false);
    setResult(undefined);
    classPlane(props.courseId, structure).then(
      (next) => {
        if (live) setResult(next);
      },
      () => {
        if (live) fail(true);
      },
    );
    return () => {
      live = false;
    };
  }, [structure, props.courseId, attempt]);
  if (error) return <div className="course-layout-status" role="alert">
    章节排版失败，课程内容仍保留。
    <button type="button" onClick={() => retry(n => n + 1)}>重新排版</button>
  </div>;
  if (!result)
    return (
      <p className="course-layout-status" role="status">
        正在排列章节…
      </p>
    );
  return <TreeScene {...props} layout={result} />;
}
type TreeProps = {
  connections?:OutputConnection[];
  practicePlan?: StudentPractice;
  pointsOnly?: boolean;
  route:ReturnType<typeof import("./courseStops").courseStops>;
  optional?: ReadonlySet<string>;
  courseId: string;
  memory: EditorView;
  detailOpen: boolean;
  map: ClassCourseMap;
  taskStates?: ReadonlyMap<string, string>;
  practice: boolean;
  swap: (v: boolean) => void;
  anchor: string;
  choose: (id: string, practice: boolean, locateOnly?: boolean) => void;
  close: () => void;
  learned: ReadonlySet<string>;
  addTask?: (id: string) => void;
  chapterActions?: ChapterActions;
};
function TreeScene({
  connections,
  optional,
  pointsOnly,
  route:trail,
  practicePlan,
  memory,
  detailOpen,
  map,
  practice,
  swap,
  anchor,
  choose,
  close,
  learned,
  taskStates,
  addTask,
  chapterActions,
  layout,
}: TreeProps & { layout: Awaited<ReturnType<typeof classPlane>> }) {
  const relations=useMemo(()=>connections ? connectionEdges(connections) : undefined,[connections]);
  const routed=useMemo(()=>relations ? routeClassEdges(layout,relations) : layout.dependencies,[layout,relations]);
  const knowledge = useMemo(
    () => practicePlan ? [] :
      map.chapters.flatMap((ch) =>
        ch.nodes.map((n) => ({ ...n, chapterId: ch.id })),
      ),
    [map, practicePlan],
  );
  const firstPosition=new Map<string,(typeof knowledge)[number]>();
  for(const point of knowledge)if(!firstPosition.has(point.id))firstPosition.set(point.id,point);
  const editorPath=[...firstPosition.values()];
  const path = practicePlan?.steps.map(step => ({ id: step.taskId, title: step.title })) ?? editorPath;
  const kIds = new Set(path.map((n) => n.id));
  const frames: StageChapter[] = layout.frames.map((frame, i) => {
    const section = practicePlan?.chapters.find(c => c.id === frame.id);
    if (section) return {
      ...frame, tone: 1, displayNumber: i + 1, title: section.title,
      meta: section.completed + "/" + section.items.length,
    };
    const chapter = map.chapters.find((c) => c.id === frame.id);
    const unique = editorPath.filter(n=>n.chapterId===chapter?.id);
    const positions = pointsOnly ? unique : chapter?.nodes??[];
    const rows = positions.filter(n=>!optional?.has(n.id));
    return {
      ...frame,
      tone: 1,
      displayNumber: i + 1,
      title: chapter?.title ?? "",
      meta: chapterActions
        ? rows.length + ` 个${pointLabel}`
        : rows.length ? rows.filter((n) => learned.has(n.id)).length + "/" + rows.length
        : positions.length ? "选学" : chapter?.nodes.length ? "重复引用" : "",
    };
  });
  const geometry = { frames, points: layout.points };
  const [reducedMotion, reduce] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => reduce(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  const [route, R] = useState(memory.route ?? true),
    [pose, Pose] = useState<"front" | "rotated">("front"),
    [zoom, Z] = useState(100);
  const stage = useRef<CourseImmersiveStageHandle>(null),
    flat = useRef<HTMLDivElement>(null);
  const fitFlat = () => {
    const viewport = flat.current;
    const content = viewport?.firstElementChild;
    if (!viewport || !(content instanceof HTMLElement)) return;
    const padding = getComputedStyle(viewport);
    const footer = host.current?.querySelector<HTMLElement>(".st-canvas-footer");
    const available = (footer?.offsetTop ?? viewport.clientHeight) - viewport.offsetTop;
    const width = viewport.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
    const height = available - parseFloat(padding.paddingTop) - 12;
    Z(Math.max(1, Math.floor(100 * Math.min(1, width / content.offsetWidth, height / content.offsetHeight))));
    viewport.scrollTo(0, 0);
  };
  const [inset, adjust] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel =
      host.current?.closest(".cw-map")?.querySelector<HTMLElement>(".cw-map-panel");
    if (!detailOpen || !panel) {
      adjust(0);
      return;
    }
    const sync = () =>
      adjust(
        panel.offsetWidth < (host.current?.offsetWidth ?? 0) * 0.8
          ? Math.ceil((host.current?.getBoundingClientRect().right ?? panel.getBoundingClientRect().right) - panel.getBoundingClientRect().left) + 16
          : 0,
      );
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [detailOpen]);
  useLayoutEffect(() => {
    R(memory.route ?? true);
    const api = stage.current;
    const canvas = host.current;
    if (!api || !canvas) return;
    const frame = requestAnimationFrame(() => {
      const camera = cameraForViewport(
        memory.camera,
        canvas.clientWidth,
        canvas.clientHeight,
      );
      if (camera) api.setViewState(camera);
      if (anchor && !detailOpen)
        api.reveal((practice ? "mirror-" : "") + anchor);
    });
    return () => {
      cancelAnimationFrame(frame);
      memory.camera = {
        ...api.getViewState(),
        viewport: { width: canvas.clientWidth, height: canvas.clientHeight },
      };
    };
  }, [memory]);
  const [plane] = useState(() => {
    const element = document.createElement("div");
    element.dataset.courseEditPlane = "";
    return element;
  });
  const naming = chapterActions?.naming;
  const chapterFocus = layout.frames.find((frame) => frame.id === naming);
  useEffect(() => {
    if (!chapterFocus) return;
    const raf = requestAnimationFrame(() => {
      const target = (flat.current ?? plane).querySelector<HTMLElement>(
        '[data-course-chapter="' + CSS.escape(chapterFocus.id) + '"]',
      );
      const viewport = target?.closest(".st-tree")?.getBoundingClientRect();
      const frame = target?.getBoundingClientRect();
      if (
        viewport &&
        frame &&
        frame.left >= viewport.left + 12 &&
        frame.right <= viewport.right - 12 &&
        frame.top >= viewport.top + 40 &&
        frame.top + 80 < viewport.bottom - 60
      )
        return;
      const view = stage.current?.getViewState();
      if (view)
        stage.current?.setViewState({
          ...view,
          panX: chapterFocus.x,
          panY: chapterFocus.y,
        });
      else target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
  }, [chapterFocus, plane]);
  const tools = chapterActions && addTask && (
    <ChapterCanvasTools
      frames={geometry.frames}
      points={geometry.points}
      knowledge={editorPath}
      actions={chapterActions}
      addTask={addTask}
      practice={practice}
    />
  );
  const current=trail.current;
  const labels=new Map(trail.steps.map(step=>[step.id,step.stateLabel]));
  const active = detailOpen && anchor ? anchor : "";
  // The panel mounts after a selection. Reveal against its measured bounds.
  useLayoutEffect(() => {
    if (!active || !inset) return;
    const frame = requestAnimationFrame(() => {
      stage.current?.reveal((practice ? "mirror-" : "") + active);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, practice, inset]);
  const adjacent = new Set([active]);
  const indexById = new Map(path.map((n, i) => [n.id, i]));
  const position = indexById.get(active);
  if (position !== undefined) {
    for (const neighbor of [path[position - 1], path[position + 1]])
      if (neighbor) adjacent.add(neighbor.id);
    for (const edge of relations ?? map.relations ?? []) {
      if (edge.source === active) adjacent.add(edge.target);
      if (edge.target === active) adjacent.add(edge.source);
    }
  }
  const nodes: StageNode[] = geometry.points.flatMap<StageNode>((p) => {
    const index = indexById.get(p.id) ?? 0;
    const step = practicePlan?.byId.get(p.id);
    if (step) return [{
      id: "mirror-" + step.taskId, kind: "assignment", chapterId: step.taskId,
      title: step.title, code: String(index + 1).padStart(2, "0"),
      x: p.x, y: p.y, z: 0, width: 184, height: 64, tone: 1 as const,
      status: step.status,
      statusLine: step.stateLabel, current: step.status === "current",
      count: 1,
    }];
    const n = knowledge.find((n) => n.id === p.id);
    if (!n) return [];
    const tasks = n.tasks;
    const stateLabel=labels.get(n.id)??pointLabel;
    const base = {
      x: p.x,
      y: p.y,
      z: 0,
      width: 184,
      height: 64,
      chapterId: n.chapterId,
      dim: !!active && !adjacent.has(n.id),
      highlight: !!active && adjacent.has(n.id),
      status: "available",
      tone: 1 as const,
    };
    return [
      {
        ...base,
        id: n.id,
        kind: "knowledge",
        title: n.title,
        index: index + 1,
        step: route && !connections ? index + 1 : undefined,
        current: n.id === current?.id,
        status: learned.has(n.id) ? "learned" : "available",
        meta: stateLabel,
        statusLine: stateLabel,
        actions: tasks.length ? [`${practiceLabel} · ` + tasks.length + " 项"] : [],
        selected: !practice && active === n.id,
      },
      ...pointsOnly?[]:[{
        ...base,
        id: "mirror-" + n.id,
        kind: "assignment" as const,
        chapterId: n.id,
        title:
          tasks.length > 1
            ? `${practiceLabel}组 · ` + tasks.length + " 项"
            : (tasks[0]?.title ?? `暂无对应${practiceLabel}`),
        empty: !tasks.length,
        count: tasks.length,
        code: String(path.findIndex((k) => k.id === n.id) + 1).padStart(2, "0"),
        statusLine:
          tasks.length === 1 && taskStates
            ? (taskStates.get(tasks[0].id) ?? "尚未布置")
            : tasks.length
              ? practiceLabel
              : taskStates
                ? "无任务"
                : "待关联",
        selected: practice && active === n.id,
      }],
    ];
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = routed.map((edge) => ({
    ...edge,
    highlighted: !!active && (edge.source === active || edge.target === active),
  }));
  const beam = connections ? [] : path
    .filter((n) => byId.has((practice ? "mirror-" : "") + n.id))
    .map((n) => byId.get((practice ? "mirror-" : "") + n.id)!);
  const label = practice ? practiceLabel : pointLabel;
  function pick(k: string) {
    const isMirror = !pointsOnly && k.startsWith("mirror-");
    choose(isMirror ? k.slice(7) : k, isMirror || practice);
  }
  return (
    <div ref={host} className="st-tree ef-imm-page" data-view="tree">
      {hasGraphics() ? (
        <>
          {createPortal(tools, plane)}
          <TiltedCourseStage
            ref={stage}
            rightInset={inset}
            chapterActionWidth={chapterActions ? 72 : 0}
            detailOpen={detailOpen}
            keepTitleOnSelectedCard
            reducedMotion={reducedMotion}
            instantFit
            className="st-tree-stage"
            nodes={nodes}
            chapters={geometry.frames}
            edges={edges}
            beams={
              route && beam.length > 1
                ? [
                    {
                      id: "route",
                      kind: "current",
                      points: beam,
                      nodeIds: beam.map((n) => n.id),
                    },
                  ]
                : []
            }
            layer={practice ? "practice" : "skill"}
            pose={pose}
            onPoseChange={Pose}
            editingPlane={plane}
            selectedId={active ? (practice ? "mirror-" : "") + active : null}
            onBackground={close}
            onSelect={pick}
            onSemanticZoom={(_, p) => Z(p)}
            aria-label="课程树映影画布"
          />
        </>
      ) : (
        <div className="st-flat" ref={flat}>
          <div
            className="st-flat-inner"
            style={{
              zoom: zoom / 100,
              width: Math.max(
                240,
                ...geometry.frames.map((f) => f.x + f.width / 2 + 16),
              ),
              height: Math.max(
                150,
                ...geometry.frames.map((f) => f.y + f.height / 2 + 26),
              ),
            }}
          >
            {tools}
            {geometry.frames.map((f) => (
              <div
                key={f.id}
                className="st-flat-chapter"
                style={{
                  left: f.x - f.width / 2,
                  top: f.y - f.height / 2,
                  width: f.width,
                  height: f.height,
                }}
              >
                <small>第 {f.displayNumber} 章</small>
                <b>{f.title}</b>
                {practicePlan && <small>{f.meta}</small>}
              </div>
            ))}
            <svg
              className="st-flat-lines"
              width="100%"
              height="100%"
              aria-hidden="true"
            >
              {edges.map((e) => (
                <polyline
                  key={e.id}
                  fill="none"
                  points={e.points.map((p) => p.x + "," + p.y).join(" ")}
                  stroke="#a9afbf"
                  strokeWidth="2"
                />
              ))}
              {route && beam.length > 1 && (
                <polyline
                  points={beam.map((n) => n.x + "," + n.y).join(" ")}
                  fill="none"
                  stroke="#9289d3"
                  strokeWidth="2"
                  strokeDasharray="5 4"
                />
              )}
            </svg>
            {geometry.points.map((p) => {
              const step = practicePlan?.byId.get(p.id);
              if (step) return (
                <button key={p.id} data-anchor={p.id} className="st-pair practice"
                  style={{ left: p.x, top: p.y }} onClick={() => choose(p.id, true)}>
                  <span>{step.stateLabel}</span>
                  <b><Layers size={15} /> {step.title}</b>
                </button>
              );
              const n = knowledge.find((n) => n.id === p.id);
              if (!n) return null;
              const tasks = n.tasks;
              const title =
                tasks.length > 1
                  ? `${practiceLabel}组 · ` + tasks.length + " 项"
                  : (tasks[0]?.title ?? `暂无对应${practiceLabel}`);
              return (
                <button
                  key={n.id}
                  data-anchor={n.id}
                  aria-pressed={n.id === anchor}
                  className={"st-pair " + (practice ? "practice" : "")}
                  style={{ left: p.x, top: p.y }}
                  onClick={() => choose(n.id, practice)}
                >
                  <span>
                    {practice && tasks.length === 1 && taskStates
                      ? (taskStates.get(tasks[0].id) ?? "尚未布置")
                      : practice
                        ? n.title
                        : pointsOnly ? "学习点" : title}
                  </span>
                  <b>
                    {practice ? <Layers size={15} /> : <BookOpen size={15} />}{" "}
                    {practice ? title : n.title}
                  </b>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="st-canvas-footer">
        <div
          className="st-tree-controls ef-imm-toolbar"
          role="toolbar"
          aria-label="课程树工具"
        >
          {!practicePlan && !pointsOnly && <div
            className="ef-imm-segmented is-inline"
            aria-label="课程树显示内容"
          >
            {[pointLabel, practiceLabel].map((v, i) => (
              <button
                key={v}
                className={label === v ? "is-on" : ""}
                aria-pressed={label === v}
                onClick={() => swap(!!i)}
              >
                {v}
              </button>
            ))}
          </div>}
          {!connections && <button
            type="button"
            aria-pressed={route}
            onClick={() => {
              memory.route = !route;
              R(!route);
            }}
          >
            <span className="ef-imm-switch" aria-hidden="true" />
            显示学习顺序线
          </button>}
          <label className="st-locate">
            {"定位" + (practicePlan ? "任务" : "节点")}{" "}
            <select
              value={kIds.has(anchor) ? anchor : ""}
              onChange={(e) => {
                if (e.target.value) {
                  if (!practicePlan) choose(e.target.value, practice, true);
                  stage.current?.reveal(
                    (practice ? "mirror-" : "") + e.target.value,
                  );
                  flat.current
                    ?.querySelector<HTMLElement>(
                      '[data-anchor="' + CSS.escape(e.target.value) + '"]',
                    )
                    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
                }
              }}
            >
              <option value="">选择{practicePlan ? "任务" : "节点"}</option>
              {path.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!!geometry.frames.length && (
          <SceneZoomToolbar
            className="st-zoom ef-imm-controls"
            percent={zoom}
            onZoomOut={() =>
              stage.current
                ? stage.current.zoomOut()
                : Z(Math.max(1, zoom - 15))
            }
            onZoomIn={() =>
              stage.current
                ? stage.current.zoomIn()
                : Z(Math.min(200, zoom + 15))
            }
            onFit={() => (stage.current ? stage.current.fit() : fitFlat())}
            onFront={hasGraphics() ? () => stage.current?.front() : undefined}
          />
        )}
      </div>
    </div>
  );
}
