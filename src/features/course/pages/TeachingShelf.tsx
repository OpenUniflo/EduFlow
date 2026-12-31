import { practiceLabel, pointLabel } from "../classroom/labels";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Clock3,
  BookOpen,
  ClipboardCheck,
  ArrowRight,
  Search,
  Eye,
  Plus,
  Users,
  Layers,
  Grid2X2,
  List,
  Ellipsis,
  SquarePen,
  GitFork,
  FileText,
  Check,
  LibraryBig,
} from "lucide-react";
import type { PracticeGroup } from "../classroom/model";
import { useClassData } from "../classroom/client";
import "./studio.css";
export type CatalogCourse = {
  id: string;
  title: string;
  goal: string;
  chapters: number;
  knowledge: number;
  tasks: number;
  ready?: number;
  lifecycle: "draft" | "published" | "archived";
  updatedAt?: string;
  class_scoped: boolean;
  hasHistory?:boolean;
  edition?: number;
  revision?: number;
};
const states = { published: "已发布", draft: "草稿", archived: "已归档" };
function when(date?: string) {
  if (!date) return "尚未编辑";
  const diff = Math.max(0, Date.now() - Date.parse(date));
  return diff < 60000
    ? "刚刚"
    : diff < 3600000
      ? Math.floor(diff / 60000) + " 分钟前"
      : diff < 86400000
        ? Math.floor(diff / 3600000) + " 小时前"
        : new Date(date).toLocaleDateString();
}
function href(c: CatalogCourse, q = "") {
  return c.class_scoped
    ? "/teaching/courses/" + c.id + q
    : "/courses/" + c.id + "?experience=design";
}
function views(c: CatalogCourse) {
  return "/teaching/submissions?course=" + c.id;
}
function preview(c: CatalogCourse) {
  return c.class_scoped ? href(c, "?student=1") : "/courses/" + c.id;
}
function focusMenuTrigger(courseId: string) {
  document.getElementById("actions-" + courseId)?.focus({ preventScroll: true });
}
function confirmFromMenu(course: CatalogCourse, ask: (course: CatalogCourse) => void) {
  // showModal remembers the focused element. The menu item will unmount.
  focusMenuTrigger(course.id);
  ask(course);
}
export function TeachingShelf({
  owner,
  filter,
  setFilter: set,
  courses,
  create,
  archive,
  copy,
  busy,
}: {
  owner: string;
  filter: string;
  setFilter(value: string): void;
  courses?: CatalogCourse[];
  create(): void;
  archive(c: CatalogCourse): void;
  copy(c: CatalogCourse): void;
  busy: boolean;
}) {
  const queue = useClassData<{ groups: PracticeGroup[] }>(
    "groups",
    {},
    0,
    true,
    owner,
  );
  const [query, search] = useState(""),
    [sort, order] = useState("最近编辑"),
    [list, toggle] = useState(false);
  const [menu, show] = useState("");
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest(".ts-menu")) show("");
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        show("");
        focusMenuTrigger(menu);
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", key);
    };
  }, [menu]);
  const groups = queue.data?.groups ?? [];
  const total = groups.reduce((n, g) => n + g.pending, 0);
  const rows = (courses ?? [])
    .map((c) => {
      const own = groups.filter((g) => g.courseId === c.id);
      const classes = [
        ...new Map(own.map((g) => [g.classId, g.className])).values(),
      ];
      return { c, classes, pending: own.reduce((n, g) => n + g.pending, 0) };
    })
    .sort((a, b) => (b.c.updatedAt ?? "").localeCompare(a.c.updatedAt ?? ""));
  const recent = rows.find((r) => r.c.lifecycle !== "archived")?.c;
  const shown = rows.filter(
    ({ c }) =>
      (filter === "全部"
        ? c.lifecycle !== "archived"
        : states[c.lifecycle] === filter) &&
      (c.title + " " + (c.goal ?? ""))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  if (sort === "待评阅优先") shown.sort((a, b) => b.pending - a.pending);
  if (sort === "按名称")
    shown.sort((a, b) => a.c.title.localeCompare(b.c.title, "zh"));
  return (
    <div className="ts">
      <header>
        <h1>教学空间</h1>
        <div className="ts-actions">
          <Link to="/teaching/submissions?pending=1">
            <ClipboardCheck />
            待评阅 {queue.data && <b>{total}</b>}
          </Link>
          <Link to="/teaching/classes">
            <Users />
            班级管理
          </Link>
          <button className="ts-main" onClick={create}>
            <Plus />
            创建课程
          </button>
        </div>
      </header>
      {queue.error && (
        <p role="alert">待评阅统计暂时不可用，打开作业汇总可重试。</p>
      )}
      {recent && (
        <section className="ts-hero">
          <div className="ts-stack" aria-hidden="true">
            <i />
            <i />
            <i>
              <FileText />
              <GitFork />
              <Check />
            </i>
          </div>
          <div>
            <small>
              <Clock3 /> 最近编辑 · {when(recent.updatedAt)}
            </small>
            <h2>{recent.title}</h2>
            <p>{recent.goal || `继续规划章节和${practiceLabel}`}</p>
            <div className="ts-actions">
              <Link to={href(recent, "?resume=1")} state={{owner,courseTitle:recent.title}}>
                继续设计 <ArrowRight />
              </Link>
              <Link to={preview(recent)}>
                <Eye />
                预览课程
              </Link>
            </div>
          </div>
        </section>
      )}
      <div className="ts-row">
        <h2>
          我的课程 <b>{shown.length}</b>
        </h2>
        <label>
          <Search />
          <input
            type="search"
            aria-label="搜索课程"
            placeholder="搜索课程"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select
          aria-label="课程排序"
          value={sort}
          onChange={(e) => order(e.target.value)}
        >
          {["最近编辑", "待评阅优先", "按名称"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <div className="ts-view">
          {[Grid2X2, List].map((Icon, i) => (
            <button
              key={i}
              aria-label={i ? "列表视图" : "卡片视图"}
              aria-pressed={list === !!i}
              onClick={() => toggle(!!i)}
            >
              <Icon />
            </button>
          ))}
        </div>
      </div>
      <nav aria-label="课程状态">
        {["全部", "已发布", "草稿", "已归档"].map((v) => (
          <button key={v} aria-pressed={v === filter} onClick={() => set(v)}>
            {v}
          </button>
        ))}
      </nav>
      <div className={"ts-collection" + (list ? " ts-list" : "")}>
        {shown.map(({ c, classes, pending }) => {
          const Icon = [BookOpen, Layers, LibraryBig][c.id.length % 3];
          const archived = c.lifecycle === "archived";
          return (
            <article key={c.id}>
              <div className="ts-meta">
                <Icon />
                <span data-status={c.lifecycle}>
                  {states[c.lifecycle]} {c.edition ? "v" + c.edition : ""}
                </span>
                <div className="ts-menu">
                  <button
                    aria-label={"管理" + c.title}
                    id={"actions-" + c.id}
                    aria-expanded={menu === c.id}
                    onClick={() => show(menu === c.id ? "" : c.id)}
                  >
                    <Ellipsis />
                  </button>
                  {menu === c.id && (
                    <div className="ts-pop" onClick={() => show("")}>
                      <Link to={preview(c)}>预览课程</Link>
                      {c.class_scoped && (
                        <>
                          {!archived && (
                            <Link to={href(c, "?info=1")}>课程信息</Link>
                          )}
                          <button disabled={busy} onClick={() => confirmFromMenu(c, copy)}>
                            复制为草稿
                          </button>
                        </>
                      )}
                      <button disabled={busy} onClick={() => confirmFromMenu(c, archive)}>
                        {archived ? "恢复课程" : "归档"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="ts-title">
                <Link to={archived ? preview(c) : href(c)} state={{owner,courseTitle:c.title}}>{c.title}</Link>
                <p>
                  {c.chapters} 章节 · {c.knowledge} {pointLabel} · {c.tasks} {practiceLabel}
                </p>
              </div>
              <small>
                <Users />
                <span title={classes.join("、")}>
                  {classes.length
                    ? classes[0] +
                      (classes.length > 1
                        ? " 等 " + classes.length + " 个班"
                        : "")
                    : queue.data
                      ? "未关联班级"
                      : "班级信息加载中"}
                </span>
                {when(c.updatedAt)}
              </small>
              <footer>
                {!archived && (
                  <Link to={href(c)} state={{owner,courseTitle:c.title}}>
                    <SquarePen />
                    设计课程
                  </Link>
                )}
                {c.edition || c.hasHistory ? (
                  <Link to={views(c)}>
                    作业汇总 {pending > 0 && <b>{pending}</b>}
                  </Link>
                ) : (
                  <Link to={preview(c)}>预览课程</Link>
                )}
              </footer>
            </article>
          );
        })}
      </div>
      {courses && !shown.length && (
        <div className="ef-teach-empty">
          <BookOpen />
          <h2>
            {courses.length ? "没有符合条件的课程" : "创建你的第一门课程"}
          </h2>
          <button
            onClick={() => {
              if (!courses.length) create();
              else {
                search("");
                set("全部");
              }
            }}
          >
            {courses.length ? "重置筛选" : "创建课程"}
          </button>
        </div>
      )}
    </div>
  );
}
