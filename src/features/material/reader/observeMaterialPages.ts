import { selectPageAtReadingAnchor, type MaterialNavigationRequest, type VisiblePageCandidate } from "./materialReaderState";

function visiblePage(element: HTMLElement, viewport: DOMRect, rect = element.getBoundingClientRect()): VisiblePageCandidate | undefined {
  const segmentId = element.dataset.segmentId;
  const page = Number(element.dataset.pageNumber);
  const height = Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top);
  const width = Math.min(rect.right, viewport.right) - Math.max(rect.left, viewport.left);
  if (!segmentId || !Number.isFinite(page) || height <= 0 || width <= 0) return;
  return { page, segmentId, top: rect.top, bottom: rect.bottom, intersectionRatio: width * height / (rect.width * rect.height) };
}

// Both readers stack pages vertically, including unrendered placeholders.
// Read the viewport and its pages in the same frame. IntersectionObserver
// entries and even their set of visible pages can lag a scroll or a reflow.
function visiblePages(elements: NodeListOf<HTMLElement>, viewport: DOMRect) {
  let start = 0;
  let end = elements.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (elements[mid].getBoundingClientRect().bottom <= viewport.top) start = mid + 1;
    else end = mid;
  }
  const pages: VisiblePageCandidate[] = [];
  for (let i = start; i < elements.length; i++) {
    const rect = elements[i].getBoundingClientRect();
    if (rect.top >= viewport.bottom) break;
    const page = visiblePage(elements[i], viewport, rect);
    if (page) pages.push(page);
  }
  return pages;
}

export function observeMaterialPages(
  root: HTMLElement,
  request: MaterialNavigationRequest | null,
  onVisible: (page: VisiblePageCandidate) => void,
  onSettled: (token: number) => void,
) {
  const elements = root.querySelectorAll<HTMLElement>("[data-segment-id]");
  const target = request && root.querySelector<HTMLElement>(`[data-segment-id="${CSS.escape(request.segmentId)}"][data-page-number="${request.page}"]`);
  let viewport = root.getBoundingClientRect();
  let scrollTop = root.scrollTop;
  let frame = 0;
  let targetHeight = target?.offsetHeight;
  let lastTargetTop: number | undefined;
  let interrupted = false;
  let navigation = request;
  let disposed = false;

  function schedule() {
    if (!frame && !disposed) frame = window.requestAnimationFrame(read);
  }

  function read() {
    frame = 0;
    const bounds = root.getBoundingClientRect();
    const resized = bounds.width !== viewport.width || bounds.height !== viewport.height;
    const moved = scrollTop !== root.scrollTop && !resized;
    viewport = bounds;
    if (navigation && target && !(interrupted && moved)) {
      if (!interrupted && (resized || targetHeight !== target.offsetHeight)) {
        // A pending jump may have been aimed at a PDF placeholder before
        // its actual size was known. Only realign that explicit request.
        targetHeight = target.offsetHeight;
        target.scrollIntoView({ behavior: "instant", block: "center" });
        lastTargetTop = undefined;
      }
      const page = visiblePage(target, bounds);
      // Smooth scrolling can leave a neighbouring page partly visible for
      // several frames before the jump even begins. Wait for the requested
      // page at the scroll target (or the first/last page at a clamped end).
      const center = bounds.top + bounds.height / 2;
      if (page && page.page === navigation.page && (
        (page.top <= center && page.bottom >= center) ||
        (page.bottom < center && root.scrollTop <= 0) ||
        (page.top > center && root.scrollTop + root.clientHeight >= root.scrollHeight - 1)
      )) {
        if (page.top === lastTargetTop) finish(page);
        else schedule();
        lastTargetTop = page.top;
      } else lastTargetTop = undefined;
      return;
    }
    // Showing or removing a save prompt can expose another page without a
    // reading gesture. Do not replace the current segment on a layout change.
    if (moved) {
      const selected = selectPageAtReadingAnchor(visiblePages(elements, bounds), bounds.top, bounds.height);
      if (!selected) return;
      if (navigation) finish(selected);
      else onVisible(selected);
    }
    scrollTop = root.scrollTop;
  }

  function interrupt(event: Event) {
    if (event instanceof KeyboardEvent && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) return;
    if (event.type === "pointerdown" && event.target !== root) return;
    interrupted = true;
  }

  function finish(page: VisiblePageCandidate) {
    if (!navigation || disposed) return;
    onSettled(navigation.token);
    navigation = null;
    onVisible(page);
    scrollTop = root.scrollTop;
  }

  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  observer?.observe(root);
  root.addEventListener("scroll", schedule, { passive: true });
  if (request && target) {
    observer?.observe(target);
    // A new manual gesture may cancel native smooth scrolling before arrival.
    root.addEventListener("wheel", interrupt, { passive: true });
    root.addEventListener("touchmove", interrupt, { passive: true });
    root.addEventListener("pointerdown", interrupt);
    root.addEventListener("keydown", interrupt);
    target.scrollIntoView({ behavior: request.behavior, block: "center" });
    schedule();
  }
  return () => {
    disposed = true;
    observer?.disconnect();
    root.removeEventListener("scroll", schedule);
    root.removeEventListener("wheel", interrupt);
    root.removeEventListener("touchmove", interrupt);
    root.removeEventListener("pointerdown", interrupt);
    root.removeEventListener("keydown", interrupt);
    window.cancelAnimationFrame(frame);
  };
}
