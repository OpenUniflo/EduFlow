import { useEffect, useMemo, useRef } from "react";
import type { Material, MaterialSegmentContent } from "@/features/course/types";
import type { MaterialNavigationRequest } from "./materialReaderState";
import { observeMaterialPages } from "./observeMaterialPages";
import { sortMaterialSegments } from "../materialOrdering";
import { windowedRange } from "./virtualWindow";

export function DocumentMaterialViewer({ material, activeSegmentId, zoom, navigationRequest, onVisibleSegmentChange, onNavigationSettled }: {
  material: Material;
  activeSegmentId: string;
  zoom: number;
  navigationRequest: MaterialNavigationRequest | null;
  onVisibleSegmentChange(segmentId: string): void;
  onNavigationSettled(token: number): void;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const segments = useMemo(() => sortMaterialSegments(material), [material]);
  const activeIndex = Math.max(0, segments.findIndex((segment) => segment.id === activeSegmentId));
  const visible = windowedRange(activeIndex, segments.length, 2);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return observeMaterialPages(root, navigationRequest, page => onVisibleSegmentChange(page.segmentId), onNavigationSettled);
  }, [material, navigationRequest, onVisibleSegmentChange, onNavigationSettled]);

  return <section className="atlas-lesson-scroll" ref={rootRef}>
    <div className="atlas-lesson-pages" style={{ "--lesson-zoom": zoom } as React.CSSProperties}>
      {segments.map((segment, index) => {
        const near = index >= visible.start && index < visible.end;
        const content = near ? segment.content ?? {} : null;
        return <article className={`atlas-lesson-slide ${content ? `atlas-slide-${content.visual ?? (content.table ? "comparison" : content.code ? "trace" : "overview")}` : "is-placeholder"} ${segment.id === activeSegmentId ? "current" : ""}`} key={segment.id} data-segment-id={segment.id} data-page-number={segment.page ?? segment.order}>
          <div className="atlas-slide-number">{String(segment.page ?? segment.order).padStart(2, "0")}</div>
          {content ? <>
            <span className="atlas-kicker">{segment.section ?? material.title}</span><h2>{segment.title}</h2>
            <DocumentSegmentContent content={content} />
          </> : <div className="atlas-slide-placeholder" aria-hidden="true" />}
        </article>;
      })}
    </div>
  </section>;
}

/** Only the frozen text and table data cross the class release boundary. */
export function DocumentSegmentContent({ content }: { content: MaterialSegmentContent }) {
  return <>
    {content.lead ? <p className="atlas-slide-lead">{content.lead}</p> : null}
    {content.paragraphs?.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    {content.bullets?.length ? <ul>{content.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul> : null}
    {content.code ? <pre><code>{content.code}</code></pre> : null}
    {content.table ? <div className="atlas-table-wrap"><table><thead><tr>{content.table.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{content.table.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td key={`${rowIndex}-${index}`}>{cell}</td>)}</tr>)}</tbody></table></div> : null}
  </>;
}
