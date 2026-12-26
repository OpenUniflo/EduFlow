import { readPublishedPdf } from "@/shared/browser/publishedCatalog";
import { AlertTriangle, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { MaterialSegment } from "@/features/course/types";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { getMaterialSourceUrl, type MaterialVisit } from "@/features/material/ApiMaterialStorageService";
import { selectPageAtReadingAnchor, type MaterialNavigationRequest, type VisiblePageCandidate } from "./materialReaderState";
import { createPdfPageRecoveryGuard, loadPdfWithFreshSource, resolvePdfSourceUrl } from "./pdfSourceLifecycle";
import { windowedRange } from "./virtualWindow";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function PdfPageCanvas({ document, page, segment, availableWidth, zoom, active, initialAspectRatio, render, onViewedSegment, onFatalError }: {
  document: PDFDocumentProxy;
  page: number;
  segment: MaterialSegment;
  availableWidth: number;
  zoom: number;
  active: boolean;
  initialAspectRatio: number;
  render: boolean;
  onViewedSegment?(segmentId: string): void;
  onFatalError(reason: unknown): void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [aspectRatio, setAspectRatio] = useState(initialAspectRatio);
  const [rendered, setRendered] = useState(false);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || availableWidth <= 0 || !render) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    setRendered(false);
    setRenderError(false);
    document.getPage(page).then((pdfPage) => {
      if (cancelled) return;
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      setAspectRatio(baseViewport.height / baseViewport.width);
      const fitScale = availableWidth / baseViewport.width;
      const cssScale = fitScale * zoom;
      const outputScale = Math.min(window.devicePixelRatio || 1, 2);
      const renderViewport = pdfPage.getViewport({ scale: cssScale * outputScale });
      const cssViewport = pdfPage.getViewport({ scale: cssScale });
      canvas.width = Math.max(1, Math.floor(renderViewport.width));
      canvas.height = Math.max(1, Math.floor(renderViewport.height));
      canvas.style.width = `${Math.floor(cssViewport.width)}px`;
      canvas.style.height = `${Math.floor(cssViewport.height)}px`;
      renderTask = pdfPage.render({ canvas, viewport: renderViewport });
      return renderTask.promise;
    }).then(() => { if (!cancelled) setRendered(true); }).catch((error: unknown) => {
      if (!cancelled && !(error instanceof Error && error.name === "RenderingCancelledException")) {
        setRenderError(true);
        onFatalError(error);
      }
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [availableWidth, document, onFatalError, page, render, zoom]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!rendered || !active || !canvas || !onViewedSegment) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)) {
        onViewedSegment(segment.id);
        observer.disconnect();
      }
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [active, onViewedSegment, rendered, segment.id]);

  return <article className={`atlas-pdf-page ${active ? "current" : ""}`} data-segment-id={segment.id} data-page-number={page} style={{ width: availableWidth > 0 ? `${Math.round(availableWidth * zoom)}px` : "min(100%, 820px)", aspectRatio: `1 / ${aspectRatio}` }}>
    {render || rendered ? <canvas ref={canvasRef} aria-label={`PDF 第 ${page} 页`} /> : null}
    {render && !rendered ? <div className="atlas-pdf-page-loading">{renderError ? <><AlertTriangle size={20} /><span>第 {page} 页渲染失败</span></> : <><LoaderCircle size={20} className="atlas-spin" /><span>正在渲染第 {page} 页</span></>}</div> : null}
  </article>;
}

export function PdfMaterialViewer({ courseId, materialId, visit, staticSourceUrl: offlineUrl, sourcePageCount, segments, activePage, zoom, navigationRequest, onVisiblePageChange, onNavigationSettled, onViewedSegment, onFatalError }: {
  courseId: string;
  materialId: string;
  staticSourceUrl?: string;
  visit?: MaterialVisit;
  sourcePageCount: number;
  segments: MaterialSegment[];
  activePage: number;
  zoom: number;
  navigationRequest: MaterialNavigationRequest | null;
  onVisiblePageChange(page: number): void;
  onViewedSegment?(segmentId: string): void;
  onNavigationSettled(token: number): void;
  onFatalError?(message: string): void;
}) {
  const staticSourceUrl = visit || coursePreviewEnabled ? undefined : offlineUrl;
  const rootRef = useRef<HTMLElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [defaultAspectRatio, setDefaultAspectRatio] = useState(1.414);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;
  const pendingRecoveryPageRef = useRef<number | null>(null);
  const pageRecoveryGuardRef = useRef<ReturnType<typeof createPdfPageRecoveryGuard> | null>(null);
  if (!pageRecoveryGuardRef.current) {
    pageRecoveryGuardRef.current = createPdfPageRecoveryGuard(() => setReloadKey((value) => value + 1));
  }
  const pageBySegmentId = useMemo(() => new Map(segments.map((segment) => [segment.id, segment.page ?? segment.order])), [segments]);
  const visible = windowedRange(activePage - 1, segments.length, 2);
  const recoverDocumentAfterPageFailure = useCallback((reason: unknown) => {
    if (pageRecoveryGuardRef.current!.recover(reason)) pendingRecoveryPageRef.current = activePageRef.current;
  }, []);
  const reloadManually = () => {
    pendingRecoveryPageRef.current = null;
    pageRecoveryGuardRef.current!.reset();
    setReloadKey((value) => value + 1);
  };

  useEffect(() => {
    pageRecoveryGuardRef.current!.reset();
    pendingRecoveryPageRef.current = null;
  }, [courseId, materialId]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(Math.max(320, entry.contentRect.width - 72)));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let disposed = false;
    let loadingTask: ReturnType<typeof getDocument> | null = null;
    setDocument(null);
    setError(null);
    loadPdfWithFreshSource({
      resolveSourceUrl: () => resolvePdfSourceUrl(staticSourceUrl, () => getMaterialSourceUrl(courseId, materialId, visit)),
      shouldRefresh: (reason) => !staticSourceUrl && !(reason instanceof Error && reason.name === "PasswordException"),
      load: async (freshSourceUrl) => {
        const local = visit ? null : await readPublishedPdf(freshSourceUrl);
        if (disposed) throw new DOMException("PDF reader closed.", "AbortError");
        loadingTask = getDocument(local ? { data: local } : { url: freshSourceUrl });
        try {
          const loaded = await loadingTask.promise;
          if (loaded.numPages !== sourcePageCount) throw new Error(`PDF page count ${loaded.numPages} does not match Material source ${sourcePageCount}`);
          // Read one real page ratio for stable placeholders. Each visible page
          // measures itself when its canvas is actually mounted; the reader never
          // opens all 307 PDF pages up front.
          const firstPage = await loaded.getPage(1);
          const viewport = firstPage.getViewport({ scale: 1 });
          return { loaded, aspectRatio: viewport.height / viewport.width };
        } catch (reason) {
          await loadingTask.destroy();
          loadingTask = null;
          throw reason;
        }
      }
    }).then(async ({ loaded, aspectRatio }) => {
      if (disposed) return loadingTask?.destroy();
      setDefaultAspectRatio(aspectRatio);
      setDocument(loaded);
    }).catch((reason: unknown) => {
      if (disposed) return;
      const message = reason instanceof Error && reason.name === "PasswordException" ? "该课件 PDF 受密码保护，当前无法打开。" : "课件 PDF 加载失败，请检查文件是否存在或稍后重试。";
      setError(message);
      onFatalError?.(message);
    });
    return () => {
      disposed = true;
      void loadingTask?.destroy();
    };
  }, [courseId, materialId, onFatalError, reloadKey, sourcePageCount, staticSourceUrl, visit]);

  useEffect(() => {
    const page = pendingRecoveryPageRef.current;
    if (!document || page === null) return;
    pendingRecoveryPageRef.current = null;
    window.requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-page-number="${page}"]`)?.scrollIntoView({ block: "center" }));
  }, [document]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !document || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<Element, IntersectionObserverEntry>();
    let safetyTimer: number | null = null;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => entry.isIntersecting ? visible.set(entry.target, entry) : visible.delete(entry.target));
      const rootRect = root.getBoundingClientRect();
      const candidates: VisiblePageCandidate[] = Array.from(visible.values()).flatMap((entry) => {
        const element = entry.target as HTMLElement;
        const segmentId = element.dataset.segmentId;
        const page = Number(element.dataset.pageNumber);
        return segmentId && Number.isFinite(page) ? [{ page, segmentId, top: entry.boundingClientRect.top, bottom: entry.boundingClientRect.bottom, intersectionRatio: entry.intersectionRatio }] : [];
      });
      const selected = selectPageAtReadingAnchor(candidates, rootRect.top, rootRect.height);
      if (selected) onVisiblePageChange(selected.page);
      if (navigationRequest && candidates.some((candidate) => candidate.page === navigationRequest.page && (candidate.intersectionRatio >= 0.2 || (candidate.top <= rootRect.top + rootRect.height * 0.42 && candidate.bottom >= rootRect.top + rootRect.height * 0.42)))) {
        if (safetyTimer) window.clearTimeout(safetyTimer);
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => onNavigationSettled(navigationRequest.token)));
      }
    }, { root, threshold: [0.05, 0.2, 0.4, 0.65, 0.85] });
    root.querySelectorAll<HTMLElement>("[data-segment-id]").forEach((element) => observer.observe(element));
    if (navigationRequest) {
      const target = root.querySelector<HTMLElement>(`[data-segment-id="${CSS.escape(navigationRequest.segmentId)}"]`);
      if (target && pageBySegmentId.get(navigationRequest.segmentId) === navigationRequest.page) {
        window.requestAnimationFrame(() => target.scrollIntoView({ behavior: navigationRequest.behavior, block: "center" }));
        safetyTimer = window.setTimeout(() => onNavigationSettled(navigationRequest.token), 1800);
      }
    }
    return () => {
      observer.disconnect();
      if (safetyTimer) window.clearTimeout(safetyTimer);
    };
  }, [document, navigationRequest, onNavigationSettled, onVisiblePageChange, pageBySegmentId]);

  return <section className="atlas-lesson-scroll atlas-pdf-scroll" ref={rootRef}>
    {error ? <div className="atlas-pdf-state atlas-pdf-error"><AlertTriangle size={28} /><h2>课件 PDF 加载失败</h2><p>{error}</p><button className="atlas-primary" onClick={reloadManually}><RotateCcw size={15} />重新加载</button></div> : !document ? <div className="atlas-pdf-state"><LoaderCircle size={30} className="atlas-spin" /><h2>正在加载原始 PDF</h2><p>首次打开可能需要几秒钟。</p></div> : <div className="atlas-pdf-pages" style={{ "--pdf-zoom": zoom } as React.CSSProperties}>
      {segments.map((segment, index) => {
        const page = segment.page ?? segment.order;
        return <PdfPageCanvas key={segment.id} document={document} page={page} segment={segment} availableWidth={availableWidth} zoom={zoom} active={page === activePage} initialAspectRatio={defaultAspectRatio} render={index >= visible.start && index < visible.end} onViewedSegment={onViewedSegment} onFatalError={recoverDocumentAfterPageFailure} />;
      })}
    </div>}
  </section>;
}
