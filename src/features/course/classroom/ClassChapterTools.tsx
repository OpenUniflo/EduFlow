import {routeClassEdges} from "./classPlane";
import {MilestonePorts,type LinkTools} from "./MilestonePorts";
import { pointLabel } from "./labels";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { GitBranch, GripVertical, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import type { StageChapter } from "@/features/course/immersive/CourseImmersiveStage";
import type { CourseMapNode } from "./courseMap";

import type { PositionActions } from "./ClassRouteTools";

export type ChapterActions = PositionActions & {
  linkTools?:LinkTools;
  addConnection(from: string, to: string, id?:string): void;
  connection?:import("./LearningOrder").Connection;
  create(after?: string): void;
  editName(name: string | null): void;
  removeChapter?: {disabled:boolean; apply(id:string):void};
  rename(from: string, to: string): void;
  reorder(from: string, to: string): void;
  naming: string | null;
  nameValue: string;
  changeName(value: string): void;
  draggedTask: string;
  linkTask(point: string, task: string): void;
  insertAt(chapter: string, anchor: HTMLElement): void;
};

export function RemoveChapter({actions,id,name,label,dismiss}:{actions:ChapterActions;id:string;name:string;label?:string;dismiss?():void}){
  const remove=actions.removeChapter;
  if(!remove)return null;
  return <button type="button" disabled={remove.disabled} title="从课程移除章节"
    aria-label={"从课程移除章节："+name} onClick={()=>{dismiss?.();remove.apply(id);}}>
    <Trash2 size={14}/>{label}
  </button>;
}

export type CardPoint = { id: string; x: number; y: number };
const chapterMime = "application/x-course-chapter";
const nodeMime = "application/x-course-step";

export function ChapterCanvasTools({
  frames,
  points,
  knowledge,
  actions,
  milestones,
  edges,
}: {
  frames: StageChapter[];
  points: CardPoint[];
  knowledge: (CourseMapNode & { chapterId: string })[];
  actions: ChapterActions;
  milestones: boolean;
  edges:ReturnType<typeof import("./classPlane").routeClassEdges>;
}) {
  const [drag, setDrag] = useState<{
    kind: "chapter" | "node" | "relation";
    id: string;
  } | null>(null);
  const menu=useRef<HTMLDetailsElement|null>(null);
  useEffect(()=>{
    function dismiss(event:PointerEvent|KeyboardEvent){
      const current=menu.current;
      if(!current?.open)return;
      if(event instanceof KeyboardEvent){
        if(event.key!=="Escape")return;
        event.preventDefault();
        current.querySelector("summary")?.focus();
      }else if(current.contains(event.target as Node))return;
      current.open=false;
    }
    document.addEventListener("pointerdown",dismiss,true);
    document.addEventListener("keydown",dismiss,true);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss,true);
      document.removeEventListener("keydown",dismiss,true);
    };
  },[]);
  const [target, setTarget] = useState("");
  const pointById = new Map(points.map((p) => [p.id, p]));
  function start(event: DragEvent, kind: "chapter" | "node" | "relation", id: string) {
    event.dataTransfer.setData(kind === "chapter" ? chapterMime : kind==="relation"?"application/x-course-relation":nodeMime, id);
    event.dataTransfer.effectAllowed = "move";
    setDrag({ kind, id });
  }
  function end() {
    setDrag(null);
    setTarget("");
  }
  function over(event: DragEvent, key: string) {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setTarget(key);
  }
  function drop(event: DragEvent, chapter: string, before?: string) {
    event.preventDefault();
    event.stopPropagation();
    if (drag?.kind === "chapter") actions.reorder(drag.id, chapter);
    if (drag?.kind === "node") actions.move(drag.id, chapter, before);
    end();
  }
  const arrow=useId();
  const pending=actions.connection;
  const preview=!milestones && pending?.from && pending.to && !edges.some(e=>e.source===pending.from && e.target===pending.to)
    ?routeClassEdges({frames,points},[{id:"preview",relation:"prerequisite",source:pending.from,target:pending.to}])[0]:undefined;
  const label=(id:string)=>knowledge.find(n=>n.id===id)?.title;
  return (
    <>
      {!milestones && <div className="st-link-tools lo-tools"><svg className="st-link-paths" width="1" height="1">
        {edges.map(e=><polyline key={e.id} role="button" tabIndex={0} aria-label={"学习顺序："+label(e.source)+" → "+label(e.target)}
          aria-pressed={pending?.id===e.id} fill="none" points={e.points.map(p=>p.x+","+p.y).join(" ")}
          onClick={()=>actions.addConnection(e.source,e.target,e.id)}
          onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();actions.addConnection(e.source,e.target,e.id);}}}/>)}
        {preview && <>
          <defs><marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M1 1L9 5L1 9" stroke="var(--brand)" strokeWidth="1.5" fill="none"/>
          </marker></defs>
          <polyline className="lo-ghost" markerEnd={"url(#"+arrow+")"} fill="none" points={preview.points.map(p=>p.x+","+p.y).join(" ")}/>
        </>}
      </svg></div>}
      {milestones && actions.linkTools && <MilestonePorts tools={actions.linkTools} points={points} edges={edges}/>}
      {frames.map((frame, index) => {
        const name = frame.title;
        const nodes = knowledge.filter((n) => n.chapterId === frame.id);
        const originX = frame.x - frame.width / 2,
          originY = frame.y - frame.height / 2;
        const chapterTarget = "chapter:" + name;
        return (
          <section
            aria-label={"章节块：" + name}
            data-course-chapter={frame.id}
            key={frame.id}
            className={
              "st-canvas-chapter" +
              (drag ? " dragging" : "") +
              (target === chapterTarget ? " over-chapter" : "")
            }
            style={{
              left: originX,
              top: originY,
              width: frame.width,
              height: frame.height,
            }}
            onDragOver={(event) => drag && over(event, chapterTarget)}
            onDrop={(event) => drop(event, frame.id)}
            onDragLeave={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                )
              )
                setTarget("");
            }}
          >
            <details className="st-chapter-heading-controls" name="chapter-actions" onToggle={event=>{
              if(event.currentTarget.open)menu.current=event.currentTarget;
            }}>
              <summary aria-label={"管理章节："+name} title="管理章节"><MoreHorizontal size={18}/></summary>
              <div onClick={event=>{
                if((event.target as Element).closest("button") && menu.current)menu.current.open=false;
              }}>
                {actions.openChapterIds && <small>{actions.openChapterIds.includes(frame.id)?"草稿开放":"草稿未开放"}</small>}
                <button draggable aria-label={"拖动章节："+name} title="拖动调整章序"
                  onDragStart={e=>start(e,"chapter",frame.id)} onDragEnd={end}>
                  <GripVertical size={16}/>拖动调整章序
                </button>
                <button aria-label={"编辑章名："+name} onClick={()=>actions.editName(frame.id)}>
                  <Pencil size={14}/>编辑章名
                </button>
                <button aria-label={"在"+name+"后添加章节"} onClick={()=>actions.create(frame.id)}>
                  <Plus size={14}/>添加下一章
                </button>
                <RemoveChapter actions={actions} id={frame.id} name={name} label="移除章节"/>
              </div>
            </details>
            {actions.naming === frame.id && (
              <ChapterName
                name={name}
                value={actions.nameValue}
                change={actions.changeName}
                taken={frames.map((f) => f.title)}
                save={(next) => actions.rename(frame.id, next)}
                close={() => actions.editName(null)}
              />
            )}
            {drag?.kind === "chapter" &&
              target === chapterTarget &&
              drag.id !== frame.id && (
                <span className="st-drop-caption">移到第 {index + 1} 章</span>
              )}
            {!milestones &&
              nodes.map((node, i) => {
                const point = pointById.get(node.id);
                if (!point) return null;
                const left = point.x - originX - 92,
                  top = point.y - originY - 32;
                return (
                  <div
                    key={node.id}
                    className="st-card-order"
                    style={{ left, top }}
                    onDragOver={(e) => {
                      if (drag?.kind === "node") over(e, node.id + "/before");
                    }}
                    onDrop={(e) => {
                      if (drag?.kind === "node") drop(e, frame.id, node.id);
                    }}
                  >
                    <button
                      draggable
                      aria-label={`拖动${pointLabel}：` + node.title}
                      title="拖动排序或移入另一章"
                      onDragStart={(e) => start(e, "node", node.id)}
                      onDragEnd={end}
                    >
                      <GripVertical size={13} />
                    </button>
                    <button className="st-dependency-port" draggable aria-label={"从"+node.title+"拖出先修关系"} title={`拖到后续${pointLabel}`}
                      onDragStart={e=>start(e,"relation",node.id)} onDragEnd={end}><GitBranch size={12}/></button>
                    {drag?.kind==="relation" && drag.id!==node.id && <button className="st-relation-drop" aria-label={"连接到"+node.title}
                      onDragOver={e=>over(e,node.id)} onDrop={e=>{e.preventDefault();e.stopPropagation();actions.addConnection(drag.id,node.id);end();}} />}
                    {drag?.kind === "node" &&
                      drag.id !== node.id &&
                      [false, true].map((after) => {
                        const key = node.id + (after ? "/after" : "/before");
                        return (
                          <div
                            key={key}
                            className={
                              "st-insert-zone " +
                              (after ? "after" : "before") +
                              (target === key ? " over" : "")
                            }
                            aria-label={
                              "放到" + node.title + (after ? "之后" : "之前")
                            }
                            onDragOver={(e) => over(e, key)}
                            onDrop={(e) =>
                              drop(e, frame.id, after ? nodes[i + 1]?.id : node.id)
                            }
                          >
                            {target === key && (
                              <small>
                                {after ? "放在此节点之后" : "放在此节点之前"}
                              </small>
                            )}
                          </div>
                        );
                      })}
                  </div>
                );
              })}
            {!milestones && actions.draggedTask && nodes.map((node) => {
              const point = pointById.get(node.id);
              return point && <button key={node.id} className="st-draft-target"
                style={{ left: point.x - originX - 92, top: point.y - originY - 32 }}
                aria-label={"将草稿关联到" + node.title}
                onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "link"; }}
                onDrop={(e) => {
                  e.preventDefault(); e.stopPropagation();
                  if (e.dataTransfer.getData("application/x-eduflow-draft-task") === actions.draggedTask)
                    actions.linkTask(node.id, actions.draggedTask);
                }}>{node.title}</button>;
            })}
            {!milestones && (
              <button
                className={
                  "st-chapter-insert" + (!nodes.length ? " empty" : "")
                }
                aria-label={"在" + name + `添加${pointLabel}`}
                onClick={(e) => actions.insertAt(frame.id, e.currentTarget)}
              >
                <Plus size={14} />
                {drag?.kind === "node" && target === chapterTarget
                  ? nodes.length
                    ? "移到本章末尾"
                    : "移到本章第一步"
                  : `添加${pointLabel}`}
              </button>
            )}
          </section>
        );
      })}
    </>
  );
}

export function ChapterName({
  dialog,
  name, value, change,
  taken,
  save,
  close,
}: {
  dialog?: boolean;
  name: string;
  value: string;
  change(value: string): void;
  taken: string[];
  save: (name: string) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const clean = value.trim();
  const duplicate = clean !== name && taken.includes(clean);
  function commit() {
    if (!clean || duplicate) return;
    if (clean !== name) save(clean);
    else close();
  }
  return (
    <form
      className={dialog ? undefined : "st-inline-chapter-name"}
      onSubmit={(e) => {
        e.preventDefault();
        commit();
      }}
    >
      <label>
        章节名称
        <input
          ref={ref}
          value={value}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        />
      </label>
      <button type="submit" disabled={!clean || duplicate}>
        确定
      </button>
      {duplicate && <small role="alert">此章名已在本课使用</small>}
    </form>
  );
}
