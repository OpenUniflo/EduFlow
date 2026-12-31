import { BookOpen } from "lucide-react";
import type { PanelMaterialResult } from "./usePanelMaterial";
import { materialSegmentCountLabel } from "@/shared/learning/materialPresentation";
import { MaterialPageView } from "@/features/material/reader/MaterialPageView";
import { PanelActions, PanelHeading, PanelNotice } from "./PanelActions";

/**
 * The material panel shows the active segment through the reader's own page
 * renderer. Its single expand action opens the reader page at that segment;
 * there is no second, panel-only material presentation.
 */
export function MaterialPanel({ courseId, materialId, value, onClose }: {
  courseId: string;
  materialId: string;
  value?: PanelMaterialResult;
  onClose(): void;
}) {
  const material = value?.material;
  const segment = value?.material ? value.segment : undefined;
  const visit = value?.material ? value.visit : undefined;
  const readerHref = segment && (`/courses/${encodeURIComponent(courseId)}/materials/${encodeURIComponent(materialId)}?segment=${encodeURIComponent(segment.id)}` +
    (visit ? `&edition=${encodeURIComponent(visit.edition)}` : ""));
  return <aside className="ef-object-panel" aria-label={material ? `${material.title} 资料面板` : "资料面板"}>
    <PanelHeading icon={<BookOpen size={16} />} closeLabel="关闭资料面板" onClose={onClose}
      label={material ? `资料 · ${materialSegmentCountLabel(material.type, material.segments.length)}` : "资料"}
      title={material?.title ?? (value ? "无法打开资料" : "正在核对资料…")} />
    <div className="ef-object-panel-body">
      {!value ? <p className="ef-object-empty" role="status">正在读取资料…</p>
        : "problem" in value ? <PanelNotice message={value.problem} retry={value.retry} />
        : segment ? <MaterialPageView visit={visit} material={value.material} segment={segment} />
        : <p className="ef-object-empty">这份资料还没有可阅读的内容。</p>}
    </div>
    {segment && readerHref && <footer className="ef-object-panel-foot">
      <span>{segment.page ? `第 ${segment.page} 页` : "只读资料"}</span>
      <PanelActions expand={{ kind: "page", href: readerHref }} />
    </footer>}
  </aside>;
}
