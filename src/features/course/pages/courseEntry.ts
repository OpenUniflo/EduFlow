import { atlasEnabled } from "@/shared/atlasVisibility";
import { archiveHref } from "@/features/archive/model/atlasParams";

/**
 * Course entries are one route (`/courses/:id`) reached from several surfaces.
 * The entry carries its own return address and a stable source identity; the
 * Course header only ever renders the source's label from this one map.
 */
export type CourseEntrySource = "home" | "my" | "archive" | "works" | "records" | "teaching" | "course";

export const COURSE_ENTRY_LABELS: Record<CourseEntrySource, string> = {
  home: "首页",
  my: "我的",
  archive: "档案",
  works: "作品",
  records: "记录",
  course: "原课程",
  teaching: "教学"
};

/** Longest prefix wins; `/works/...` still returns to 作品. */
const SOURCE_BY_PATH: ReadonlyArray<{ prefix: string; source: CourseEntrySource }> = [
  { prefix: "/courses", source: "course" },
  { prefix: "/classwork", source: "course" },
  { prefix: "/works", source: "works" },
  { prefix: "/archive", source: "archive" },
  { prefix: "/records", source: "records" },
  { prefix: "/teaching", source: "teaching" },
  { prefix: "/profile", source: "my" },
  { prefix: "/", source: "home" }
];

export type CourseEntry = {
  source: CourseEntrySource;
  label: string;
  returnTo: string;
};

export type CourseEntryState = {
  courseEntry: {
    source: CourseEntrySource;
    returnTo: string;
  };
};

export type CourseView = "route" | "tree";

/** Only an ordinary activation opens an in-place surface or updates its bookmark. */
export function opensHere(event: Pick<MouseEvent, "defaultPrevented" | "button" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">) {
  return !event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

function isSource(value: unknown): value is CourseEntrySource {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COURSE_ENTRY_LABELS, value);
}

function safeInternalPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  if (/[\r\n]/.test(value)) return null;
  return value;
}

export function courseEntrySourceForPath(path: string): CourseEntrySource | null {
  const [pathname, search] = path.split("#", 1)[0].split("?", 2);
  if (pathname === "/" && new URLSearchParams(search).get("panel") === "1") return "my";
  const match = SOURCE_BY_PATH.find((entry) => pathname === entry.prefix || pathname.startsWith(`${entry.prefix}/`));
  return match?.source ?? null;
}

export function fallbackCourseReturn(courseId: string) {
  if (!atlasEnabled) return "/";
  return archiveHref({ focus: `course:${courseId}` });
}

/** Nested state used by every surface that opens the Course page. */
export function courseEntryState(source: CourseEntrySource, returnTo: string): CourseEntryState {
  return { courseEntry: { source, returnTo } };
}

/**
 * Resolve the one visible back label and target. An explicit source wins;
 * otherwise the return path identifies the surface. A missing or foreign
 * return target falls back to Home when the map is closed.
 */
export function resolveCourseEntry(state: unknown, courseId: string): CourseEntry {
  const fallback: CourseEntry = atlasEnabled
    ? { source: "archive", label: COURSE_ENTRY_LABELS.archive, returnTo: fallbackCourseReturn(courseId) }
    : { source: "home", label: COURSE_ENTRY_LABELS.home, returnTo: "/" };
  const record = state && typeof state === "object" ? state as Record<string, unknown> : null;
  const nested = record?.courseEntry && typeof record.courseEntry === "object"
    ? record.courseEntry as Record<string, unknown>
    : null;
  const candidate = safeInternalPath(nested?.returnTo) ?? safeInternalPath(record?.returnTo);
  if (!candidate) return fallback;
  const inferred = courseEntrySourceForPath(candidate);
  const source = isSource(nested?.source) ? nested.source : inferred;
  if (!source || (!atlasEnabled && (source === "archive" || inferred === "archive"))) return fallback;
  return {
    source,
    label: COURSE_ENTRY_LABELS[source],
    returnTo: candidate
  };
}

export function courseViewFromSearch(search: string): CourseView {
  return new URLSearchParams(search).get("view") === "route" ? "route" : "tree";
}

/** `view=course` is the sole URL representation of the Course tree. */
export function courseViewSearch(search: string, view: CourseView): URLSearchParams {
  const next = new URLSearchParams(search);
  if (view === "tree") next.set("view", "course");
  else next.set("view", "route");
  return next;
}
