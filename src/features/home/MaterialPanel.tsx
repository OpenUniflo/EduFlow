import { BookOpen, X } from "lucide-react";
import type { PanelMaterial } from "./usePanelMaterial";
import { materialSegmentCountLabel } from "@/shared/learning/materialPresentation";
import { MaterialPageView } from "@/features/material/reader/MaterialPageView";
import { PanelActions } from "./PanelActions";

/**
 * The material panel shows the active segment through the reader's own page
 * renderer. Its single expand action opens the reader page at that segment;
 * there is no second, panel-only material presentation.
 */
export function MaterialPanel({ courseId, materialId, value, onClose }: {
  courseId: string;
  materialId: string;
  value?: PanelMaterial | null;
  onClose(): void;
}) {
  const { material, segment, visit } = value ?? {};

  if (value === undefined) return <aside className="ef-object-panel" role="status">正在核对资料…</aside>;
  if (!material) {
    return <aside className="ef-object-panel" aria-label="资料面板">
      <header className="ef-object-panel-head"><div><span>资料</span><h2>资料暂时无法加载</h2></div><button type="button" className="ef-home-icon" onClick={onClose} aria-label="关闭资料面板"><X size={15} /></button></header>
      <div className="ef-object-panel-body"><p className="ef-object-empty">这份资料可能已下架或不可见。</p></div>
    </aside>;
  }

  if (!segment) {
    return <aside className="ef-object-panel" aria-label="资料面板">
      <header className="ef-object-panel-head"><div><span>资料</span><h2>{material.title}</h2></div><button type="button" className="ef-home-icon" onClick={onClose} aria-label="关闭资料面板"><X size={15} /></button></header>
      <div className="ef-object-panel-body"><p className="ef-object-empty">这份资料还没有可阅读的内容。</p></div>
    </aside>;
  }

  const readerHref = `/courses/${encodeURIComponent(courseId)}/materials/${encodeURIComponent(materialId)}?segment=${encodeURIComponent(segment.id)}` +
    (visit ? `&edition=${encodeURIComponent(visit.edition)}` : "");
  return <aside className="ef-object-panel" aria-label={`${material.title} 资料面板`}>
    <header className="ef-object-panel-head">
      <span className="ef-object-panel-icon" aria-hidden="true"><BookOpen size={16} /></span>
      <div><span>资料 · {materialSegmentCountLabel(material.type, material.segments.length)}</span><h2>{material.title}</h2></div>
      <button type="button" className="ef-home-icon" onClick={onClose} aria-label="关闭资料面板"><X size={15} /></button>
    </header>
    <div className="ef-object-panel-body"><MaterialPageView visit={visit} material={material} segment={segment} /></div>
    <footer className="ef-object-panel-foot">
      <span>{segment.page ? `第 ${segment.page} 页` : "只读资料"}</span>
      <PanelActions expand={{ kind: "page", href: readerHref }} />
    </footer>
  </aside>;
}
