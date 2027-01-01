import {waitLabel} from "@/shared/learning/courseFrontier";
import { hasWebGL2 } from "@/shared/browser/webgl";
import { chapterNumberLabel } from "@/shared/learning/chapterNumbering";
import { coursePositionLabel, pointLabel } from "./labels";
import type { StudentPractice } from "./studentPractice";
import { cameraForViewport, type EditorView } from "./editorView";
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SceneZoomToolbar } from "@/shared/scene/SceneZoomToolbar";
import { createPortal } from "react-dom";
import { Layers } from "lucide-react";
import { chapterTitleHtml, pointCardHtml, TiltedCourseStage } from "../immersive/TiltedCourseStage";
import { useCourseTransition } from "../immersive/useCourseTransition";
import type {
  CourseImmersiveStageHandle,
  StageChapter,
  StageNode,
} from "../immersive/CourseImmersiveStage";
import type {Relations} from "./courseSurface";
import {coursePlacements} from "./coursePlacements";
import { classPlane, classStructure, milestonePlane } from "./classPlane";
import { ChapterCanvasTools, type ChapterActions } from "./ClassChapterTools";
import type { ClassCourseMap } from "./courseMap";
import "../immersive/immersive.css";
// Both renderers use the same escaped markup.
const PointContent=memo(function PointContent({html}:{html:string}){
  return <span className="st-point-content" dangerouslySetInnerHTML={{__html:html}}/>;
});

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
  milestones?:Relations;
  progress?:boolean;
  practicePlan?: StudentPractice;
  route:ReturnType<typeof import("./courseStops").courseStops>;
  optional?: ReadonlySet<string>;
  courseId: string;
  memory: EditorView;
  detailOpen: boolean;
  map: ClassCourseMap;
  taskStates?: ReadonlyMap<string, string>;
  anchor: string;
  choose: (id: string,milestone?:string) => void;
  close: () => void;
  learned: ReadonlySet<string>;
  chapterActions?: ChapterActions;
};
function TreeScene({
  sceneKey,
  milestones,
  progress=false,
  optional,
  route:trail,
  practicePlan,
  memory,
  detailOpen,
  map,
  anchor,
  choose,
  close,
  learned,
  taskStates,
  chapterActions,
  layout,
}: TreeProps & { layout: Awaited<ReturnType<typeof classPlane>> }) {
  const structure=milestones?.structure;
  const plan=useMemo(()=>structure?milestonePlane(layout,structure):undefined,[layout,structure]);
  const routed=progress ? plan?.dependencies.filter(edge=>
    milestones?.visible.has(edge.source) && milestones.visible.has(edge.target))??[] : layout.dependencies;
  const suggested = new Set(map.relations?.filter(edge => edge.strength === "soft").map(edge => edge.id));
  const marker = useId();
  const knowledge = useMemo(
    () => practicePlan ? [] : coursePlacements(map)
      .map(place=>({
        ...place.node,id:place.viewId,nodeId:place.node.id,chapterId:place.chapterId,
        chapterNumber: place.chapterNumber,
        location:coursePositionLabel(place.chapterTitle, place.lessonTitle===place.node.title?undefined:place.lessonTitle),
      })),
    [map, practicePlan],
  );
  const path = progress ? [...milestones?.cards.values()??[]] : practicePlan?.steps.map(step => ({ id: step.taskId, title: step.title })) ?? knowledge;
  const face = (id: string) => practicePlan ? "mirror-" + id : id;
  const counts=new Map<string,number>();
  if(progress && milestones?.available)for(const id of milestones.visible){
    const chapter=milestones.cards.get(id)?.place.chapterId;
    if(chapter)counts.set(chapter,(counts.get(chapter)??0)+1);
  }
  const frames: StageChapter[] = (plan?.frames??layout.frames).map((frame, i) => {
    const section = practicePlan?.chapters.find(c => c.id === frame.id);
    if (section) return {
      ...frame, tone: 1, displayNumber: i + 1, title: section.title,
      meta: section.completed + "/" + section.items.length,
    };
    const chapter = map.chapters.find((c) => c.id === frame.id);
    const pointIds = [...new Set(knowledge.filter(n => n.chapterId === chapter?.id).map(n => n.nodeId))];
    const required = pointIds.filter(id => !optional?.has(id));
    return {
      ...frame,
      tone: 1,
      displayNumber: i + 1,
      title: chapter?.title ?? "",
      meta: progress ? milestones?.available ? (counts.get(frame.id)??0)+" 个里程碑" : "" : chapterActions
        ? pointIds.length + ` 个${pointLabel}`
        : required.length ? "已学 " + required.filter(id => learned.has(id)).length + "/" + required.length
        : pointIds.length ? "选学" : chapter?.nodes.length ? "重复引用" : "",
    };
  });
  const geometry = { frames, points: progress ? plan?.points.filter(p=>milestones?.visible.has(p.id))??[] : layout.points };
  const [reducedMotion, reduce] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => reduce(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  const [pose, Pose] = useState<"front" | "rotated">("front"),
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
  const {entering,enterPhase,enterOverlay} = useCourseTransition(host,sceneKey,true,reducedMotion || !hasWebGL2() || progress);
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
      if (anchor && !detailOpen && !progress) api.reveal(face(anchor));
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
  const tools = chapterActions && (
    <ChapterCanvasTools
      frames={geometry.frames}
      points={geometry.points}
      knowledge={knowledge.filter(n=>n.id===n.nodeId)}
      actions={chapterActions}
      milestones={progress} edges={routed}
    />
  );
  const current=trail.current;
  const labels=new Map(trail.steps.map(step=>[step.id,step.stateLabel]));
  const active = detailOpen ? progress ? milestones?.selected??"" : anchor : "";
  // Only a new selection needs to reveal its position.
  useLayoutEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(() => {
      stage.current?.reveal(face(active));
      flat.current?.querySelector<HTMLElement>('[data-anchor="' + CSS.escape(active) + '"]')
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
  const selectedPoint = progress ? active : knowledge.find(n => n.id === active)?.nodeId ?? active;
  const adjacent = new Set([active,selectedPoint]);
  const indexById = new Map(path.map((n, i) => [n.id, i]));
  const position = indexById.get(active);
  if (position !== undefined) {
    if (!progress) {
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
    if(progress){
      const card=milestones?.cards.get(p.id);
      if(!card)return [];
      const {place,title,task}=card;
      const restricted=trail.waiting.some(row=>row.id===place.node.id && row.reason==="prerequisite");
      const state=restricted ? waitLabel.prerequisite : taskStates?.get(p.id);
      const related=adjacent.has(p.id);
      return [{
        id:p.id,kind:"knowledge",chapterId:place.chapterId,title,index:index+1,
        x:p.x,y:p.y,z:0,width:184,height:64,tone:1,
        ariaLabel:coursePositionLabel(title,task===title?undefined:task,state,place.chapterTitle,place.node.title),
        status:"available",statusLine:task!==title?task:place.node.title,
        actions:state?[state]:[],courseCard:true,flagged:true,
        selected:active===p.id,dim:!!active && !related,highlight:!!active && related,
      }];
    }
    const n = knowledge.find((n) => n.id === p.id);
    if (!n) return [];
    const flagged=n.tasks.some(t=>milestones?.cards.has(t.id));
    const state=labels.get(n.nodeId)??pointLabel;
    const learning=optional?.has(n.nodeId) ? "选学" : chapterActions ? "必修" : "必修 · "+state;
    const count=n.tasks.length ? n.tasks.length+" 项实践" : "";
    const description=[learning,count,flagged?"含里程碑":""].filter(Boolean).join(" · ");
    const related=adjacent.has(n.id) || adjacent.has(n.nodeId);
    return [{
      id:n.id,kind:"knowledge",chapterId:n.chapterId,title:n.title,index:index+1,
      x:p.x,y:p.y,z:0,width:184,height:64,tone:1,
      ariaLabel:[n.title,description,chapterNumberLabel(n.chapterNumber),n.location,`第 ${index+1} 处`].filter(Boolean).join(" · "),
      status:learned.has(n.nodeId) ? "learned" : "available",
      current: n.nodeId===current?.id,
      statusLine:learning,actions:count?[count]:[],courseCard:true,flagged,
      selected:active===n.id,dim:!!active && !related,highlight:!!active && related,
    }];
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = routed.map((edge) => ({
    ...edge,
    kind: progress ? "practice" as const : edge.kind,
    directed: !practicePlan,
    dashed: !progress && suggested.has(edge.id),
    highlighted: !!active && (edge.source === selectedPoint || edge.target === selectedPoint),
  }));
  const locatable=path.filter(n=>byId.has(face(n.id)));
  const beam = practicePlan ? nodes : [];
  function pick(k: string) {
    if(progress){
      const card=milestones?.cards.get(k);
      if(card && milestones?.visible.has(k))choose(card.place.viewId,k);
      return;
    }
    choose(practicePlan ? k.slice("mirror-".length) : k);
  }
  return (
    <div ref={host} inert={entering} className={`st-tree ef-imm-page ${entering?"is-entering":""} ${entering && enterPhase==="run"?"is-enter-run":""}`} data-view="tree"
      data-relations={practicePlan ? undefined : progress ? "milestones" : "learning"} data-editing={!!chapterActions}>
      {enterOverlay}
      {hasWebGL2() ? (
        <>
          {tools && createPortal(tools, plane)}
          <TiltedCourseStage
            ref={stage}
            rightInset={inset}
            detailOpen={detailOpen}
            keepTitleOnSelectedCard
            reducedMotion={reducedMotion}
            instantFit
            className={entering ? "st-tree-stage ef-imm-stage-wrap" : "st-tree-stage"}
            nodes={nodes}
            chapters={geometry.frames}
            edges={edges}
            beams={
              beam.length > 1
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
            layer={practicePlan ? "practice" : "skill"}
            pose={pose}
            onPoseChange={Pose}
            editingPlane={plane}
            selectedId={active && byId.has(face(active)) ? face(active) : null}
            onBackground={close}
            onSelect={pick}
            onSemanticZoom={(_, p) => Z(p)}
            aria-label="课程树画布"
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
                <div className="ef-imm-chapter-label st-flat-title" dangerouslySetInnerHTML={{__html:chapterTitleHtml(f)}}/>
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
                  <path d="M0 0L10 5L0 10Z" fill={progress ? "var(--practice)" : "var(--brand-ink)"} />
                </marker>
              </defs>
              {edges.map((e) => (
                <polyline
                  key={e.id} className="st-dependency"
                  fill="none"
                  points={e.points.map((p) => p.x + "," + p.y).join(" ")}
                  markerEnd={e.directed ? "url(#" + marker + ")" : undefined}
                  opacity={e.highlighted ? 1 : active ? 0.2 : 0.72}
                  stroke={progress ? "var(--practice)" : "var(--brand-ink)"}
                  strokeDasharray={e.dashed ? "5 4" : undefined}
                  strokeWidth="2"
                />
              ))}
              {beam.length > 1 && (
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
                  style={{ left: p.x, top: p.y }} onClick={() => choose(p.id)}>
                  <span>{step.stateLabel}</span>
                  <b><Layers size={15} /> {step.title}</b>
                </button>
              );
              const n = byId.get(p.id);
              if (!n) return null;
              return (
                <button key={n.id} type="button" data-anchor={n.id}
                  className={`st-layer-pair st-point-card${n.flagged?" is-flagged":""}${n.current?" is-current":""}`}
                  aria-pressed={active===n.id} aria-label={n.ariaLabel} data-dim={n.dim}
                  style={{left:p.x,top:p.y}} onClick={()=>pick(n.id)}>
                  <PointContent html={pointCardHtml(n)}/>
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
          <label className="st-locate">
            <span>定位{practicePlan ? "任务" : "节点"}</span>
            <select
              value={progress ? active : byId.has(face(anchor)) ? anchor : ""}
              onChange={(e) => {
                if (e.target.value) {
                  if (!practicePlan) pick(e.target.value);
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
              {locatable.map((n) => (
                <option key={n.id} value={n.id}>
                  {"location" in n ? n.location+" · "+n.title:n.title}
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
