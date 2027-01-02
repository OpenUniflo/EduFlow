import { pointLabel, practiceLabel } from "./labels";
import { useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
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
  route,
  map,
  actions,
  inspect,
  selected,
  memory,
  detail,
  close,
  focus,
}: {
  route: ReturnType<typeof courseStops>;
  map: ClassCourseMap;
  actions?: ChapterActions;
  inspect: (id: string, task?: string, taskLayer?:boolean, place?:import("@/shared/learning/courseLocations").ChapterLocation) => void;
  memory: EditorView;
  focus?: string;
  selected: string;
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
  const sections = map.chapters;
  const chapters = sections.map((c, i) => ({
    chapterId: c.id,
    chapterTitle: c.title,
    chapterNumber: i + 1,
  }));
  const nodes = map.chapters.flatMap((c) => c.nodes);
  const steps=route.placements;
  const reducedMotion=useReducedMotion();
  const layout = buildWindingRoute(steps, width, chapters, true);
  const go = (id: string) => {
    const stop = steps.find((s) => s.id === id);
    if (!stop) return;
    expand(false);
    inspect(stop.nodeId, undefined, false, stop);
  };
  const sidebar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (sidebar.current) sidebar.current.scrollTop = 0;
  }, [selected, !!detail]);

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
  }, [selected, showingDetail, width]);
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
              reducedMotion={!!reducedMotion}
              trail={memory}
              focusStepId={focus}
              selectedStepId={detail ? selected : undefined}
              onClear={detail ? close : undefined}
              showHeader={false}
              showAdjust={false}
              onSelect={(s) => go(s.id)}
              onStart={(s) => go(s.id)}
              renderStepTools={
                actions
                  ? (s) =>
                      s.kind === "practice" ? null : (
                        <RouteTools step={s} actions={actions} chapters={map.chapters}/>
                      )
                  : undefined
              }
              renderChapterTools={
                actions
                  ? (id) => (
                      <div className="ct-chapter-tools" data-route-interactive>
                        {actions.openChapterIds && <small className="st-scope" data-open={actions.openChapterIds.includes(id)}>
                          {actions.openChapterIds.includes(id)?"草稿开放":"草稿未开放"}
                        </small>}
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
          <section className="ct-inspector" key={selected}>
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
                {map.chapters.length +
                    " 章节 · " +
                    nodes.length +
                    ` ${pointLabel} · ` +
                    new Set(nodes.flatMap((n) => n.tasks.map((t) => t.id)))
                      .size +
                    " " + practiceLabel}
              </small>
            </section>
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
