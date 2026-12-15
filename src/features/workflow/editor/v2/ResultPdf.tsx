import { useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = worker;
export default function ResultPdf({ src }: { src: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, set] = useState<PDFDocumentProxy>();
  const [page, go] = useState(1);
  const [error, fail] = useState(false);
  useEffect(() => {
    const task = getDocument({ url: src, enableXfa: false });
    let live = true;
    task.promise
      .then((d) => {
        if (live) set(d);
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      void task.destroy();
    };
  }, [src]);
  useEffect(() => {
    const el = canvas.current;
    if (!doc || !el) return;
    let task: RenderTask | undefined,
      live = true;
    doc
      .getPage(page)
      .then((p) => {
        if (!live) return;
        const { width, height } = p.getViewport({ scale: 1 });
        const viewport = p.getViewport({
          scale: Math.min(2, 2200 / Math.max(width, height)),
        });
        el.width = viewport.width;
        el.height = viewport.height;
        task = p.render({ canvas: el, viewport });
        return task.promise;
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [page, doc]);
  if (error) return <span role="alert">无法预览 PDF，请下载后查看。</span>;
  if (!doc) return <span role="status">正在读取 PDF…</span>;
  return (
    <span>
      <span className="rr-line">
        <button
          className="rr-action"
          type="button"
          disabled={page === 1}
          onClick={() => go(page - 1)}
        >
          上一页
        </button>
        {page} / {doc.numPages}
        <button
          className="rr-action"
          type="button"
          disabled={page === doc.numPages}
          onClick={() => go(page + 1)}
        >
          下一页
        </button>
      </span>
      <canvas aria-label={"PDF 第 " + page + " 页"} ref={canvas} />
    </span>
  );
}
