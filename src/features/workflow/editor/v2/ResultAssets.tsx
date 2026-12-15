import { lazy, Suspense, useEffect, useState } from "react";
import { FileText, Download, ExternalLink } from "lucide-react";
import { isRef, MiB, type FileRef } from "../../domain/v2/files";
import { fileUrl } from "../../browser/workflowFiles";
import { publicLink, row, gridRows } from "./resultContent";
import { ResultTable } from "./ResultTable";

const Pdf = lazy(() => import("./ResultPdf"));
type Asset = {
  kind: string;
  name: string;
  url?: string;
  file?: FileRef;
  mime?: string;
  size?: number;
};
const types: Record<string, string> = {
  jpg: "image",
  jpeg: "image",
  gif: "image",
  png: "image",
  webp: "image",
  avif: "image",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  ogg: "audio",
  mp4: "video",
  mov: "video",
  webm: "video",
  pdf: "pdf",
  txt: "text",
  csv: "csv",
  doc: "file",
  docx: "file",
  xls: "file",
  xlsx: "file",
};
export function asAsset(value: unknown, mode: string): Asset | undefined {
  const file = isRef(value) ? value : undefined;
  const info = row(value) ? value : {};
  if (!file && info.title && mode === "auto") return;
  const url = file
    ? undefined
    : publicLink(
        typeof value === "string" ? value : (info.url ?? info.src ?? info.href),
      );
  if (!file && !url) return;
  const name =
    file?.name ||
    String(
      info.name || info.filename || url?.pathname.split("/").pop() || "附件",
    );
  const mime =
    file?.mime || String(info.mime ?? info.mimeType ?? info.contentType ?? "");
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const media = mime.split("/")[0] || info.type;
  const kind =
    typeof media === "string" && ["image", "video", "audio"].includes(media)
      ? media
      : mime === "text/csv"
        ? "csv"
        : mime === "text/plain"
          ? "text"
          : mime === "application/pdf"
            ? "pdf"
            : Object.prototype.hasOwnProperty.call(types, ext)
              ? types[ext]
              : mode === "image"
                ? "image"
                : file || mode === "file"
                  ? "file"
                  : undefined;
  if (!kind) return;
  return {
    kind,
    name,
    mime,
    size: file?.size ?? (typeof info.size === "number" ? info.size : undefined),
    file,
    url: url?.href,
  };
}

async function address(a: Asset, signal?: AbortSignal) {
  if (!a.file) return a.url!;
  return fileUrl(a.file, signal);
}
async function read(a: Asset, signal: AbortSignal, limit: number) {
  const response = await fetch(await address(a, signal), {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!response.ok || !response.body) throw Error();
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw Error();
      chunks.push(new Uint8Array(value));
    }
  } finally {
    await reader.cancel();
  }
  return new Blob(chunks, {
    type: response.headers.get("content-type") || a.mime,
  });
}

function Preview({ asset: a, close }: { asset: Asset; close: () => void }) {
  const [src, set] = useState<string>();
  const [error, fail] = useState(false);
  const [zoom, toggle] = useState(false);
  const [grid, show] = useState<ReturnType<typeof gridRows>>();
  const { url, file, kind } = a;
  const id = file?.id;
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    let blob = "";
    async function load() {
      if (kind === "image") {
        set(await address(a, signal));
        return;
      }
      const data = await read(
        a,
        signal,
        kind === "text" || kind === "csv"
          ? 2 * MiB
          : kind === "pdf"
            ? 20 * MiB
            : 64 * MiB,
      );
      if (signal.aborted) return;
      if (kind === "text") {
        set(await data.text());
        return;
      }
      if (kind === "csv") {
        const { parse } = await import("csv-parse/browser/esm/sync");
        const matrix = parse(await data.text(), {
          bom: true,
          skip_empty_lines: true,
          relax_column_count: true,
          to: 5002,
          max_record_size: 128 * 1024,
        }) as string[][];
        if (
          !matrix.length ||
          matrix.length > 5001 ||
          matrix.some((r) => r.length > 128)
        )
          throw Error();
        show(gridRows(matrix));
        return;
      }
      blob = URL.createObjectURL(data);
      set(blob);
    }
    load().catch(() => {
      if (!signal.aborted) fail(true);
    });
    return () => {
      controller.abort();
      if (blob) URL.revokeObjectURL(blob);
    };
  }, [id, url, kind]);
  const Tag = kind === "audio" ? "audio" : "video";
  return (
    <span className="rr-panel">
      <span className="rr-line">
        {kind === "image" && src && !error && (
          <button
            type="button"
            className="rr-action"
            onClick={() => toggle(!zoom)}
          >
            {zoom ? "适应宽度" : "放大图片"}
          </button>
        )}
        <button type="button" className="rr-action" onClick={close}>
          收起预览
        </button>
      </span>
      {error ? (
        <span role="alert">
          预览不可用，文件可能过大、已过期或来源限制了访问。请检查权限或打开原文件。
        </span>
      ) : grid ? (
        <ResultTable {...grid} />
      ) : src === undefined ? (
        <span role="status">正在加载…</span>
      ) : kind === "text" ? (
        <pre>{src || "暂无文本"}</pre>
      ) : kind === "pdf" ? (
        <Suspense fallback="正在加载文档…">
          <Pdf src={src} />
        </Suspense>
      ) : kind === "image" ? (
        <span className="rr-picture" data-zoom={zoom}>
          <img
            alt={a.name}
            src={src}
            referrerPolicy="no-referrer"
            onError={() => fail(true)}
          />
        </span>
      ) : (
        <Tag controls playsInline src={src} onError={() => fail(true)} />
      )}
    </span>
  );
}

function AssetCard({
  asset: a,
  active,
  select,
  inline,
}: {
  asset: Asset;
  active: boolean;
  select: () => void;
  inline: boolean;
}) {
  const [failed, fail] = useState(false);
  const [busy, setBusy] = useState(false);
  const format = /\.docx?$/i.test(a.name)
    ? "Word 文档"
    : /\.xlsx?$/i.test(a.name)
      ? "Excel 工作簿"
      : a.mime;
  async function download() {
    setBusy(true);
    fail(false);
    try {
      const link = document.createElement("a");
      // A signed response may carry a percent-encoded Content-Disposition.
      // Use the verified bytes with the original file name in this origin.
      const blob = URL.createObjectURL(
        await read(a, new AbortController().signal, 64 * MiB),
      );
      link.href = blob;
      setTimeout(() => URL.revokeObjectURL(blob), 30000);
      link.download = a.name;
      link.rel = "noopener noreferrer";
      link.click();
    } catch {
      fail(true);
    } finally {
      setBusy(false);
    }
  }
  const action =
    a.kind === "image"
      ? "查看图片"
      : a.kind === "audio"
        ? "播放音频"
        : a.kind === "video"
          ? "播放视频"
          : "预览文件";
  return (
    <span className="rr-line rr-asset">
      <FileText size={16} />
      <span>
        <strong>{a.name}</strong>
        <small title={a.mime}>
          {[
            a.url && new URL(a.url).hostname,
            format,
            a.size !== undefined && Math.ceil(a.size / 1024) + " KB",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </span>
      {a.kind !== "file" && !active && (
        <button type="button" className="rr-action" onClick={select}>
          {action}
        </button>
      )}
      {!inline &&
        (a.file || (a.kind === "file" && !failed) ? (
          <button
            type="button"
            className="rr-action"
            disabled={busy}
            onClick={download}
          >
            <Download size={14} />
            {busy ? "下载中…" : "下载"}
          </button>
        ) : (
          <a href={a.url} target="_blank" rel="noopener noreferrer">
            打开原文件 <ExternalLink size={12} />
          </a>
        ))}
      {failed && <span role="alert">下载失败，请检查权限或打开原文件。</span>}
    </span>
  );
}
export function ResultAssets(props: { assets: Asset[]; inline?: boolean }) {
  // New output must never inherit permission to load a previously opened item.
  const identity = JSON.stringify(props.assets.map((a) => a.file?.id ?? a.url));
  return <AssetList key={identity} {...props} />;
}
function AssetList({
  assets,
  inline = false,
}: {
  assets: Asset[];
  inline?: boolean;
}) {
  const [index, set] = useState(-1);
  const active = assets[index];
  const gallery = assets.length > 1 && assets.every((a) => a.kind === "image");
  return (
    <span className="wf-rich rr-assets">
      {assets.map((asset, i) => (
        <span className="rr-item" key={i}>
          <AssetCard
            asset={asset}
            inline={inline}
            active={i === index}
            select={() => set(i)}
          />
          {!gallery && i === index && (
            <Preview asset={asset} close={() => set(-1)} />
          )}
        </span>
      ))}
      {gallery && active && (
        <>
          <span className="rr-line">
            <button
              type="button"
              className="rr-action"
              disabled={!index}
              onClick={() => set(index - 1)}
            >
              上一张
            </button>
            {index + 1} / {assets.length} · {active.name}
            <button
              type="button"
              className="rr-action"
              disabled={index === assets.length - 1}
              onClick={() => set(index + 1)}
            >
              下一张
            </button>
          </span>
          <Preview key={index} asset={active} close={() => set(-1)} />
        </>
      )}
    </span>
  );
}
