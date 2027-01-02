import type { ReactNode } from "react";
import { Check, ChevronRight, LockKeyhole, Play } from "lucide-react";
import type { WindingStepInput } from "@/features/course/immersive/courseTreeLayout";
import { Button } from "@/shared/ui/Button";
import guide from "./routeGuide.svg";
import "./pointTrail.css";

export type TrailPoint = WindingStepInput & { nodeId: string; summary: string };

export function pointSummary(point: WindingStepInput, practice: number, exercises: number, questions?: number, fallback?: string) {
  if (point.status === "locked") return point.stateLabel;
  const details = [
    point.requirement === "optional" && "选学",
    questions ? questions + " 题练习" : exercises ? exercises + " 组练习" : "",
    practice && practice + " 项实践",
    !practice && !exercises && (fallback || point.stateLabel || point.meta)
  ].filter(Boolean);
  return [...new Set(details)].join(" · ");
}

export type TrailChapter = { id:string; title:string; number:number };
export type TrailEditing = {
  chapters: TrailChapter[];
  orderPoint?(point:TrailPoint): ReactNode;
  chapterEnd(chapter:TrailChapter, empty:boolean): ReactNode;
};

/** Positions follow teaching order alone. The route never adds a stop for an activity. */
export type TrailPlan = { points: TrailPoint[]; current?: string; label: string; resume(): void };
export function PointTrail({ points, current, label, open, resume, focusNodeId, selected, inspecting, editing }: TrailPlan & {
  editing?: TrailEditing;
  open(id: string): void; focusNodeId?: string; selected?:string; inspecting?:boolean;
}) {
  if (!points.length && !editing) return <p role="status">这门课还没有可查看的学习点。</p>;
  const chapters = new Map<string, TrailPoint[]>();
  // Drafts can have empty chapters. Student chapters come only from authorized placements.
  editing?.chapters.forEach(ch=>chapters.set(ch.id, []));
  const numbers = new Map<string, number>();
  for (const point of points) {
    if (!chapters.has(point.chapterId)) chapters.set(point.chapterId, []);
    chapters.get(point.chapterId)!.push(point);
    if (!numbers.has(point.nodeId)) numbers.set(point.nodeId, numbers.size + 1);
  }
  const activePoint = !editing && points.find(p=>p.id===current);
  let index = 0;
  return <div className="ef-point-trail" data-ordering={!!editing?.orderPoint}>
    {[...chapters].map(([id,group],i) => {
      const first = group[0];
      const chapter = editing?.chapters[i] ?? {id,title:first.chapterTitle,number:first.chapterNumber};
      const required = [...new Map(group.filter(p => p.requirement !== "optional").map(p => [p.nodeId, p])).values()];
      return <section data-route-chapter-id={id} key={id}>
        <h3 tabIndex={-1}><span>第 {chapter.number} 章</span>{chapter.title}
          <small>{editing ? new Set(group.map(p=>p.nodeId)).size + " 个学习点" :
            required.length ? "必修 " + required.filter(p => p.learned).length + " / " + required.length : "选学"}</small>
        </h3>
        <ol>{group.map(point => {
          const active = activePoint === point;
          const n = index++;
          return <li key={point.id} data-reverse={n % 2 === 1} data-status={point.status}
            data-locate={point.nodeId === focusNodeId || undefined} aria-current={active ? "step" : undefined}>
            <svg className="ef-trail-path" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
              {n > 0 && <path d="M50 0 Q0 6 0 50" vectorEffect="non-scaling-stroke" />}
              {n + 1 < points.length && <path d="M0 50 Q0 94 50 100" vectorEffect="non-scaling-stroke" />}
            </svg>
            {editing?.orderPoint ? editing.orderPoint(point) : <button type="button" className="ef-trail-open" aria-expanded={selected === point.id || undefined} data-point={point.id} onClick={() => open(point.id)}>
              <span className="ef-trail-disk" aria-hidden>
                {active ? <img alt="" src={guide}/> : point.learned ? <Check size={21}/> :
                  point.status === "locked" ? <LockKeyhole size={16}/> : numbers.get(point.nodeId)}
              </span>
              <span className="ef-trail-text"><strong>{point.title}<ChevronRight size={14}/></strong>
                <small>{point.summary}</small>
                {point.learned && <span className="ef-trail-sr">已完成</span>}
              </span>
            </button>}
            {active && <Button variant="primary" className="ef-trail-resume" aria-hidden={inspecting || undefined} disabled={inspecting} icon={<Play size={14} fill="currentColor"/>} onClick={resume}>{label}</Button>}
          </li>;
        })}</ol>
        {editing?.chapterEnd(chapter, !group.length)}
      </section>;
    })}
  </div>;
}
