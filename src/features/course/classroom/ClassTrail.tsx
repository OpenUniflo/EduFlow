import { pointLabel, practiceLabel } from "./labels";
import type { StudentPractice } from "./studentPractice";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Flag,
  ListTree,
  Pencil,
  Plus,
  Target,
  X,
} from "lucide-react";
import { CourseRouteView } from "../immersive/CourseRouteView";
import { buildWindingRoute } from "../immersive/courseTreeLayout";
import type { ClassCourseMap } from "./courseMap";
import { ChapterAdd, RouteTools } from "./ClassRouteTools";
import { RemoveChapter, type ChapterActions } from "./ClassChapterTools";
import type { courseStops } from "./courseStops";
import type { EditorView } from "./editorView";
import "./trail.css";

export function ClassTrail({
  optional,
  pointsOnly,
  route,
  practicePlan,
  map,
  actions,
  inspect,
  selected,
  selectedTask,
  nextPractice,
  memory,
  detail,
  close,
  focus,
}: {
  practicePlan?: StudentPractice;
  pointsOnly?: boolean;
  route: ReturnType<typeof courseStops>;
  optional?: ReadonlySet<string>;
  map: ClassCourseMap;
  actions?: ChapterActions;
  inspect: (id: string, task?: string, taskLayer?:boolean, place?:import("@/shared/learning/courseLocations").ChapterLocation) => void;
  memory: EditorView;
  focus?: string;
  selected: string;
  selectedTask?: string;
  nextPractice?: ReactNode;
  detail?: ReactNode;
  close(): void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(0);

  const [index, expand] = useState(false);
  useLayoutEffect(() => {
    const host = area.current!;
    const measure = () => {
      if (host.clientWidth) resize(Math.min(host.clientWidth - 12, 740));
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const sections = practicePlan?.chapters ?? map.chapters;
  const chapters = sections.map((c, i) => ({
    chapterId: c.id,
    chapterTitle: c.title,
    chapterNumber: i + 1,
  }));
  const positions = map.chapters.flatMap((c) => c.nodes);
  const nodes = pointsOnly ? [...new Map(positions.filter(n=>!optional?.has(n.id)).map(n=>[n.id,n])).values()] : positions;
  const {current}=practicePlan??route;
  const steps=practicePlan?.steps??(pointsOnly?route.placements:route.steps);
  const layout = buildWindingRoute(steps, width, chapters, true);
  const selectedId = selectedTask ? "assignment:" + selectedTask : selected;
  const go = (id: string) => {
    const stop = steps.find((s) => s.id === id);
    if (!stop) return;
    expand(false);
    inspect(stop.nodeId, stop.taskId,undefined,pointsOnly?stop:undefined);
  };
  const sidebar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (sidebar.current) sidebar.current.scrollTop = 0;
  }, [selectedId, !!detail]);

  // On a phone the inspector floats over the lower part of the route.
  // Move only its scrollport and restore the previous reading position on close.
  const showingDetail = Boolean(detail);
  useLayoutEffect(() => {
    const lane = area.current?.querySelector<HTMLElement>(".ef-imm-route-view");
    const node = lane?.querySelector<HTMLElement>(
      ".ef-imm-route-step.is-selected",
    );
    const panel = sidebar.current;
    if (
      !showingDetail ||
      !lane ||
      !node ||
      !panel ||
      !matchMedia("(max-width: 900px)").matches
    )
      return;
    const previous = lane.scrollTop;
    const top = lane
      .querySelector(".ef-imm-route-sticky")!
      .getBoundingClientRect().bottom;
    const bottom = panel.getBoundingClientRect().top;
    const rect = node.getBoundingClientRect();
    if (bottom > top && (rect.bottom > bottom || rect.top < top)) {
      lane.scrollTop += (rect.top + rect.bottom - top - bottom) / 2;
      return () => {
        lane.scrollTop = previous;
      };
    }
  }, [selectedId, showingDetail, width]);
  return (
    <div className="ct-trail" data-editing={!!actions}>
      <section className="ct-body">
        <div className="ct-top">
          <h2>学习路线</h2>
          <button
            className="ct-index"
            aria-expanded={index}
            aria-label="路线概览"
            onClick={() => {
              if (detail) close();
              expand(!index);
            }}
          >
            <ListTree />
          </button>
          {actions && (
            <button aria-label="新建章节" onClick={() => actions.create()}>
              <Plus />
              <span>新建章节</span>
            </button>
          )}
        </div>
        <div className="ct-road" data-narrow={width < 480} ref={area}>
          {width > 0 && (
            <CourseRouteView
              mode="page"
              courseTitle={map.title}
              steps={steps}
              layout={layout}
              usingActiveRoute={false}
              reducedMotion={false}
              trail={memory}
              focusStepId={focus}
              selectedStepId={detail ? selectedId : undefined}
              onClear={detail ? close : undefined}
              showHeader={false}
              showAdjust={false}
              onSelect={(s) => go(s.id)}
              onStart={(s) => go(s.id)}
              renderStepTools={
                actions
                  ? (s) =>
                      s.kind === "practice" ? null : (
                        <RouteTools step={s} actions={actions} />
                      )
                  : undefined
              }
              renderChapterTools={
                actions
                  ? (id) => (
                      <div className="ct-chapter-tools" data-route-interactive>
                        {actions.naming === id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (actions.nameValue.trim())
                                actions.rename(id, actions.nameValue.trim());
                            }}
                          >
                            <input
                              aria-label="章节名称"
                              autoFocus
                              required
                              maxLength={120}
                              value={actions.nameValue}
                              onChange={(e) =>
                                actions.changeName(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.stopPropagation();
                                  actions.editName(null);
                                }
                              }}
                            />
                            <button type="submit">保存</button>
                            <button
                              type="button"
                              onClick={() => actions.editName(null)}
                            >
                              取消
                            </button>
                          </form>
                        ) : (
                          <>
                            <button
                              aria-label="编辑章节名称"
                              title="编辑章节名称"
                              onClick={() => actions.editName(id)}
                            >
                              <Pencil />
                            </button>
                            <RemoveChapter actions={actions} id={id}
                              name={chapters.find(c=>c.chapterId===id)?.chapterTitle ?? "本章"}/>
                            <ChapterAdd
                              chapter={id}
                              label={
                                chapters.find((c) => c.chapterId === id)
                                  ?.chapterTitle
                              }
                              actions={actions}
                            />
                          </>
                        )}
                      </div>
                    )
                  : undefined
              }
            />
          )}
        </div>
      </section>
      <aside
        className="ct-aside"
        ref={sidebar}
        data-expanded={index || !!detail}
        onKeyDown={(e) => {
          if (e.key === "Escape" && index) {
            e.stopPropagation();
            expand(false);
          }
        }}
      >
        {detail ? (
          <section className="ct-inspector" key={selectedId}>
            <button className="ct-return" onClick={close}>
              <span className="route-desktop-back">
                <ArrowLeft />
                返回课程概览
              </span>
              <span className="route-mobile-back">
                <X />
                关闭节点详情
              </span>
            </button>
            <div className="cw-panel-content">{detail}</div>
          </section>
        ) : (
          <>
            <section>
              <h3>
                <Target />
                课程概览
              </h3>
              <strong>{map.title}</strong>
              <p>{map.goal}</p>
              <small>
                {practicePlan
                  ? "已完成 " + practicePlan.completed + " / " + steps.length
                  : actions
                  ? map.chapters.length +
                    " 章节 · " +
                    nodes.length +
                    ` ${pointLabel} · ` +
                    new Set(nodes.flatMap((n) => n.tasks.map((t) => t.id)))
                      .size +
                    ` ${practiceLabel}`
                  : !nodes.length ? "仅选学"
                  : route.courseStatus.completedCount +
                    " / " +
                    nodes.length +
                    " 已学"}
              </small>
            </section>
            {!actions && !nextPractice && !current && !practicePlan && route.waiting.length>0 &&
              <section><h3>暂时没有可执行的步骤</h3>
                {route.steps.filter(s=>s.status==="locked").map(step=>
                  <p key={step.id}>{step.title} · {step.stateLabel}</p>)}
              </section>}
            {!actions && (nextPractice || current) && (
              <section>
                <h3>
                  <Flag />
                  下一步
                </h3>
                {nextPractice ?? (current && <>
                <strong>{current.title}</strong>
                <button
                  className="ct-next"
                  onClick={() => {
                    expand(false);
                    if(pointsOnly)inspect(current.nodeId);else go(current.id);
                  }}
                >
                  {current.taskId
                    ? "查看任务"
                    : current.stateLabel === "未开始"
                      ? "开始学习"
                      : "继续学习"}
                </button>
                </>)}
              </section>
            )}
            <section>
              <h3>
                <ListTree />
                章节导航
              </h3>
              {sections.map((c, i) => (
                <button
                  key={c.id}
                  onClick={() => {
                    const el =
                      area.current?.querySelector<HTMLElement>(
                        ".ef-imm-route-view",
                      );
                    el?.scrollTo({
                      top: Math.max(0, layout.headers[i].y - 50),
                      behavior: matchMedia("(prefers-reduced-motion: reduce)")
                        .matches
                        ? "auto"
                        : "smooth",
                    });
                    expand(false);
                  }}
                >
                  <b>{String(i + 1).padStart(2, "0")}</b>
                  {c.title}
                  {"items" in c && <span>{c.completed}/{c.items.length}</span>}
                </button>
              ))}
            </section>
            <button
              className="ct-index"
              onClick={() => {
                expand(false);
              }}
            >
              收起概览
            </button>
          </>
        )}
      </aside>
    </div>
  );
}
