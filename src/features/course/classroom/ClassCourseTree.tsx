import { hasWebGL2 } from "@/shared/browser/webgl";
import { chapterNumberLabel } from "@/shared/learning/chapterNumbering";
import { coursePositionLabel, pointLabel, practiceLabel } from "./labels";
import type { StudentPractice } from "./studentPractice";
import { cameraForViewport, type EditorView } from "./editorView";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { SceneZoomToolbar } from "@/shared/scene/SceneZoomToolbar";
import { createPortal } from "react-dom";
import { ArrowRight, BookOpen, Layers } from "lucide-react";
import { TiltedCourseStage } from "../immersive/TiltedCourseStage";
import { useCourseTransition } from "../immersive/useCourseTransition";
import { LAYER_SWAP_MS, REFLECTION_OFFSET } from "../immersive/courseTreeLayout";
import type {
  CourseImmersiveStageHandle,
  StageChapter,
  StageNode,
} from "../immersive/CourseImmersiveStage";
import {connectionEdges,type OutputConnection} from "../learningPoints/outputConnections";
import {coursePlacements} from "./coursePlacements";
import { classPlane, classStructure, routeClassEdges } from "./classPlane";
import { ChapterCanvasTools, type ChapterActions } from "./ClassChapterTools";
import type { ClassCourseMap } from "./courseMap";
import "../immersive/immersive.css";
export function ClassCourseTree(props: TreeProps) {
  const structure = props.practicePlan
    ? JSON.stringify({
        chapters: props.practicePlan.chapters.map(ch => ({
          id: ch.id, ids: ch.items.map(step => step.taskId),
        })),
        edges: [],
      })
    : classStructure(props.map,!!props.pointsOnly);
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
  if (error) return <p className="course-layout-status" role="alert">
    暂时无法排列章节。<button type="button" onClick={() => retry(n => n + 1)}>重试</button>
  </p>;
  if (!result)
    return (
      <p className="course-layout-status" role="status">
        正在排列章节…
      </p>
    );
  return <TreeScene {...props} layout={result} />;
}
type TreeProps = {
  sceneKey?:string;
  connections?:readonly OutputConnection[];
  outputCounts?: ReadonlyMap<string, number>;
  displayOutputs?: import("./courseSurface").OutputDisplay;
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
  sceneKey,
  connections,
  outputCounts,
  displayOutputs,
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
  const outputs = connections !== undefined;
  const dual = pointsOnly && (outputCounts !== undefined || outputs);
  const routed = useMemo(() => connections === undefined
    ? layout.dependencies
    : routeClassEdges(layout, connectionEdges(connections)), [layout, connections]);
  const suggested = new Set(map.relations?.filter(edge => edge.strength === "soft").map(edge => edge.id));
  const marker = useId();
  const knowledge = useMemo(
    () => practicePlan ? [] : coursePlacements(map)
      .filter(place=>pointsOnly || place.viewId===place.node.id).map(place=>({
        ...place.node,id:place.viewId,nodeId:place.node.id,chapterId:place.chapterId,
        chapterNumber: place.chapterNumber,
        location:coursePositionLabel(place.chapterTitle, place.lessonTitle),
      })),
    [map, practicePlan,pointsOnly],
  );
  const editorPath=knowledge;
  const path = practicePlan?.steps.map(step => ({ id: step.taskId, title: step.title })) ?? editorPath;
  const kIds = new Set(path.map((n) => n.id));
  // A projection key must never shadow a real point or its repeated placement.
  let prefix = "mirror-";
  while (dual && path.some(n => n.id.startsWith(prefix))) prefix = "_" + prefix;
  const face = (id: string) => practice ? prefix + id : id;
  const frames: StageChapter[] = layout.frames.map((frame, i) => {
    const section = practicePlan?.chapters.find(c => c.id === frame.id);
    if (section) return {
      ...frame, tone: 1, displayNumber: i + 1, title: section.title,
      meta: section.completed + "/" + section.items.length,
    };
    const chapter = map.chapters.find((c) => c.id === frame.id);
    const pointIds = pointsOnly
      ? [...new Set(editorPath.filter(n => n.chapterId === chapter?.id).map(n => n.nodeId))]
      : (chapter?.nodes ?? []).map(n => n.id);
    const required = pointIds.filter(id => !optional?.has(id));
    return {
      ...frame,
      tone: 1,
      displayNumber: i + 1,
      title: chapter?.title ?? "",
      meta: chapterActions
        ? required.length + ` 个${pointLabel}`
        : required.length ? required.filter(id => learned.has(id)).length + "/" + required.length
        : pointIds.length ? "选学" : chapter?.nodes.length ? "重复引用" : "",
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
  const {entering,enterPhase,enterOverlay} = useCourseTransition(host,sceneKey,true,reducedMotion || !hasWebGL2() || outputs);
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
      if (anchor && !detailOpen) api.reveal(face(anchor));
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
  // A layer change keeps the same placement, even when it changes the
  // selected face. Only a new selection needs to reveal its position.
  useLayoutEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      stage.current?.reveal(face(active));
      flat.current?.querySelector<HTMLElement>('[data-anchor="' + CSS.escape(active) + '"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
  const selectedPoint = outputs ? active : knowledge.find(n => n.id === active)?.nodeId ?? active;
  const adjacent = new Set([active,selectedPoint]);
  const indexById = new Map(path.map((n, i) => [n.id, i]));
  const position = indexById.get(active);
  if (position !== undefined) {
    if (!outputs) {
      for (const neighbor of [path[position - 1], path[position + 1]])
        if (neighbor) adjacent.add(neighbor.id);
    }
    for (const edge of routed) {
      if (edge.source === selectedPoint) adjacent.add(edge.target);
      if (edge.target === selectedPoint) adjacent.add(edge.source);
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
    const tasks = dual ? n.tasks.filter(t => !taskStates || taskStates.has(t.id) || outputCounts?.get(t.id)) : n.tasks;
    const stateLabel=labels.get(n.nodeId)??pointLabel;
    const learningLabel = dual && !optional?.has(n.nodeId) ? "必修 · " + stateLabel : stateLabel;
    const saved = tasks.flatMap(t => displayOutputs?.cards.get(t.id) ?? []);
    const outputTitle = saved[0] ?? (displayOutputs ? n.title : tasks.length > 1
      ? `${practiceLabel}组 · ${tasks.length} 项`
      : (tasks[0]?.title ?? `暂无对应${practiceLabel}`));
    const versions = tasks.map(t => outputCounts?.get(t.id));
    const total = versions.every(v => v !== undefined) ? versions.reduce((a, b) => a + b, 0) : undefined;
    const outputLabel = saved.length > 1 ? saved[1]+(saved.length>2?" 等 "+saved.length+" 项":"")
      : saved.length ? n.title : displayOutputs && total===0 ? (tasks.length ? tasks.length+" 项任务 · 暂未保存" : "没有实践任务")
      : !tasks.length ? n.title : total === undefined
      ? (tasks.length === 1 && taskStates?.get(tasks[0].id)) || practiceLabel
      : total === 0 ? "暂无已保存版本" : "已保存 " + total + " 个版本";
    const related = adjacent.has(n.id) || (!outputs && adjacent.has(n.nodeId));
    // Use the same placement ordinal as the route, including repeated points
    // in a single lesson. Never expose projection keys as accessible names.
    const cardLabel = (title: string, status: string) => dual
      ? [title, status, chapterNumberLabel(n.chapterNumber), n.location, `第 ${index + 1} 处`].filter(Boolean).join(" · ")
      : undefined;
    const base = {
      x: p.x,
      y: p.y,
      z: 0,
      width: 184,
      height: 64,
      chapterId: n.chapterId,
      dim: !!active && !related,
      highlight: !!active && related,
      status: "available",
      tone: 1 as const,
    };
    return [
      {
        ...base,
        id: n.id,
        kind: "knowledge",
        title: n.title,
        ariaLabel: cardLabel(n.title, learningLabel),
        index: index + 1,
        step: route && !outputs ? index + 1 : undefined,
        current: n.nodeId === current?.id,
        status: learned.has(n.nodeId) ? "learned" : "available",
        meta: learningLabel,
        statusLine: learningLabel,
        actions: n.tasks.length ? [`${practiceLabel} · ` + n.tasks.length + " 项"] : [],
        ghost: outputs,
        highlight: !outputs && base.highlight,
        selected: !practice && active === n.id,
      },
      ...pointsOnly && !dual ? [] : [{
        ...base,
        id: prefix + n.id,
        kind: "assignment" as const,
        chapterId: n.id,
        title: outputTitle,
        ariaLabel: cardLabel(outputTitle, outputLabel),
        empty: !tasks.length,
        count: dual ? undefined : tasks.length,
        code: String(index + 1).padStart(2, "0"),
        ghost: dual && !outputs,
        highlight: (!dual || outputs) && base.highlight,
        statusLine: dual ? outputLabel :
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
  // The annotation shares the routed line and camera. Short or occupied
  // segments retain the detail in the inspector instead of covering a card.
  const occupied: {x:number;y:number}[] = [];
  const annotations = displayOutputs && routed.map(edge => {
    const key=JSON.stringify([edge.source,edge.target]);
    const label=displayOutputs.labels.get(key);
    if(!label)return null;
    const segments=edge.points.slice(1).map((p,i)=>{
      const q=edge.points[i];
      return {x:(p.x+q.x)/2,y:(p.y+q.y)/2,length:p.y===q.y?Math.abs(p.x-q.x):0};
    });
    const segment=segments.sort((a,b)=>b.length-a.length).find(s=>s.length>=220 &&
      !geometry.points.some(p=>Math.abs(p.x-s.x)<202 && Math.abs(p.y-s.y)<48) &&
      !occupied.some(p=>Math.abs(p.x-s.x)<220 && Math.abs(p.y-s.y)<32));
    if(!segment)return null;
    occupied.push(segment);
    return <button key={key} type="button" className="st-output-use" style={{left:segment.x,top:segment.y}}
      title={label.text} onClick={label.open}><span>{label.text}</span><ArrowRight size={14} aria-hidden/></button>;
  });
  const edges = routed.map((edge) => ({
    ...edge,
    kind: outputs ? "practice" as const : edge.kind,
    source: outputs ? face(edge.source) : edge.source,
    target: outputs ? face(edge.target) : edge.target,
    directed: pointsOnly,
    dashed: !outputs && suggested.has(edge.id),
    highlighted: !!active && (edge.source === selectedPoint || edge.target === selectedPoint),
  }));
  const beam = outputs ? [] : path.flatMap(n => byId.get(face(n.id)) ?? []);
  const label = practice ? practiceLabel : pointLabel;
  function pick(k: string, kind: StageNode["kind"]) {
    choose(kind === "assignment" ? k.slice(prefix.length) : k, kind === "assignment" || practice);
  }
  return (
    <div ref={host} inert={entering} className={`st-tree ef-imm-page ${entering?"is-entering":""} ${entering && enterPhase==="run"?"is-enter-run":""}`} data-view="tree"
      data-relations={dual ? outputs ? "output" : "learning" : undefined}>
      {enterOverlay}
      {hasWebGL2() ? (
        <>
          {createPortal(dual ? annotations : tools, plane)}
          <TiltedCourseStage
            ref={stage}
            rightInset={inset}
            chapterActionWidth={chapterActions ? 72 : 0}
            detailOpen={detailOpen}
            keepTitleOnSelectedCard
            reducedMotion={reducedMotion}
            instantFit
            className={entering ? "st-tree-stage ef-imm-stage-wrap" : "st-tree-stage"}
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
            editingPlane={dual ? undefined : plane}
            annotationPlane={dual ? plane : undefined}
            selectedId={active ? face(active) : null}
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
              "--layer-ms": LAYER_SWAP_MS + "ms",
              "--layer-x": REFLECTION_OFFSET.x + "px",
              "--layer-y": REFLECTION_OFFSET.y + "px",
              zoom: zoom / 100,
              width: Math.max(
                240,
                ...geometry.frames.map((f) => f.x + f.width / 2 + 16),
              ),
              height: Math.max(
                150,
                ...geometry.frames.map((f) => f.y + f.height / 2 + 26),
              ),
            } as CSSProperties}
          >
            {tools}
            {annotations}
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
              <defs>
                <marker id={marker} viewBox="0 0 10 10" refX="10" refY="5"
                  markerWidth="5" markerHeight="5" orient="auto">
                  <path d="M0 0L10 5L0 10Z" fill={outputs ? "var(--practice)" : "var(--brand-ink)"} />
                </marker>
              </defs>
              {edges.map((e) => (
                <polyline
                  key={e.id}
                  fill="none"
                  points={e.points.map((p) => p.x + "," + p.y).join(" ")}
                  markerEnd={e.directed ? "url(#" + marker + ")" : undefined}
                  opacity={e.highlighted ? 1 : active ? 0.2 : 0.72}
                  stroke={outputs ? "var(--practice)" : "var(--brand-ink)"}
                  strokeDasharray={e.dashed ? "5 4" : undefined}
                  strokeWidth="2"
                />
              ))}
              {route && beam.length > 1 && (
                <polyline
                  points={beam.map((n) => n.x + "," + n.y).join(" ")}
                  fill="none"
                  stroke="var(--course-route-track)"
                  opacity="0.45"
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
              const n = byId.get(p.id);
              if (!n) return null;
              const reflection = byId.get(prefix + p.id);
              if (dual && reflection) return (
                <button key={n.id} type="button" data-anchor={n.id}
                  className="st-layer-pair" aria-pressed={active === n.id} disabled={outputs && reflection.empty}
                  aria-label={(outputs ? reflection : n).ariaLabel}
                  tabIndex={outputs && reflection.empty ? -1 : undefined}
                  data-dim={n.dim} style={{ left: p.x, top: p.y }}
                  onClick={() => choose(n.id, practice)}>
                  {[n, reflection].map(card => (
                    <span key={card.id} className="st-layer-card" data-kind={card.kind}
                      data-empty={card.empty} aria-hidden={card.ghost}>
                      {card.kind === "assignment" ? <Layers size={15} /> : <BookOpen size={15} />}
                      <strong>{card.title}</strong>
                      <small>{card.statusLine}</small>
                    </span>
                  ))}
                </button>
              );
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
                    {practice ? reflection?.count === 1 && taskStates ? reflection.statusLine : n.title
                      : pointsOnly ? n.statusLine : reflection?.title}
                  </span>
                  <b>
                    {practice ? <Layers size={15} /> : <BookOpen size={15} />}{" "}
                    {practice ? reflection?.title : n.title}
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
          {dual && <span className="st-edge-key">
            {outputs ? <span>用在这里</span> : <><span>必修前置</span><span>建议</span></>}
          </span>}
          {!outputs && <button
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
            <span>定位{practicePlan ? "任务" : "节点"}</span>
            <select
              value={kIds.has(anchor) ? anchor : ""}
              onChange={(e) => {
                if (e.target.value) {
                  if (!practicePlan) choose(e.target.value, practice, true);
                  stage.current?.reveal(face(e.target.value));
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
                  {"location" in n && pointsOnly ? n.location+" · "+n.title:n.title}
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
            onFront={hasWebGL2() ? () => stage.current?.front() : undefined}
          />
        )}
      </div>
    </div>
  );
}
