import type { StageViewState } from "../immersive/CourseImmersiveStage";
export type EditorView = {
  focus?: string;
  routeAnchor?: string;
  view?: "tree" | "route";
  practice?: boolean;
  scroll?: number;
  route?: boolean;
  camera?: StageViewState & { viewport?: { width: number; height: number } };
  node?: string;
  task?: string;
  panel?: string;
};
// A camera distance and pan are meaningful in the canvas that recorded them.
// Tolerate small toolbar changes, but keep the new fit after a resize/rotation.
export function cameraForViewport(
  camera: EditorView["camera"],
  width: number,
  height: number,
) {
  const size = camera?.viewport;
  if (!size || !size.width || !size.height) return;
  if (
    Math.abs(width - size.width) <= size.width * 0.1 &&
    Math.abs(height - size.height) <= size.height * 0.1
  ) return camera;
}

export function storedView(key: string): EditorView {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
export function rememberView(key: string, value: EditorView) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Private browsing may disable storage. */
  }
}

export function panelParams(params: URLSearchParams) {
  const next = new URLSearchParams(params);
  for (const key of [
    "milestone",
    "recover",
    "node",
    "task",
    "tasks",
    "item",
    "preview",
    "canvas",
    "receipt",
    "info",
    "resume",
    "focus",
    "station",
  ])
    next.delete(key);
  return next;
}

export function courseViewState(
  params: URLSearchParams,
  fallback: "tree" | "route",
) {
  const view = params.get("view");
  return view === "course" || view === "tree"
    ? "tree"
    : view === "route"
      ? "route"
      : fallback;
}

export function changeSurface(
  params: URLSearchParams,
  view: "tree" | "route",
  practice: boolean,
  anchor: string,
  task?: string,
) {
  const next = panelParams(params);
  next.set("view", view === "tree" ? "course" : "route");
  if (practice) next.set("layer", "practice");
  else next.delete("layer");
  if (anchor) next.set("anchor", anchor);
  else next.delete("anchor");
  if (task) next.set("station", task);
  return next;
}
