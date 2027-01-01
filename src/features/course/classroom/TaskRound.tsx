import { createContext, useContext, useState, type ReactNode, type SyntheticEvent } from "react";
import { coursePositionLabel } from "./labels";
import { chapterNumberLabel } from "@/shared/learning/chapterNumbering";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import type { PracticeDelivery, StudentDelivery } from "./model";
import { roundOrder, studentTaskStatus } from "./studentCourseTasks";
import "./taskRound.css";

export const RoundContext = createContext<{
  items: StudentDelivery[];
  location?: string | string[];
  open(id: string): void;
  fromTask?: boolean;
  showMaterials?: boolean;
  acceptBack?(event?: React.MouseEvent):boolean;
} | null>(null);
export function practiceHeading({courseTitle, className, title}: Pick<StudentDelivery, "courseTitle" | "className" | "title">) {
  return [courseTitle, className, title].filter(Boolean).join(" · ");
}

export function practicePosition(place: { chapterNumber: number; chapterTitle?: string; lessonTitle?: string }, point?: string) {
  return coursePositionLabel(chapterNumberLabel(place.chapterNumber), place.chapterTitle, place.lessonTitle, point);
}

export function PracticeLocation({ delivery, close, position, label = "返回课程" }: {
  delivery: { className?: string; task: Pick<PracticeDelivery["task"], "courseTitle"> };
  close: (event: React.MouseEvent<HTMLButtonElement>) => void;
  position?: string | string[];
  label?: string;
}) {
  const context = useContext(RoundContext);
  const place = position ?? context?.location;
  const places = Array.isArray(place) ? [...new Set(place)] : place ? [place] : [];
  return <div className="cw-practice-location">
    <Button size="32" onClick={close} icon={<ArrowLeft size={15} aria-hidden />}>{context?.fromTask?"返回原任务":label}</Button>
    <div>
      <span>{[delivery.task.courseTitle, delivery.className].filter(Boolean).join(" · ")}</span>
      {places.length === 1 && <strong>{places[0]}</strong>}
      {places.length > 1 && <details>
        <summary>关联 {places.length} 处 · 查看课程位置</summary>
        <ul>{places.map(label => <li key={label}>{label}</li>)}</ul>
      </details>}
    </div>
  </div>;
}

const stamp = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export const TaskAccessContext = createContext(false);

// While a read refreshes, keep this exact task visible but pause actions,
// including controls rendered through a portal. Only a focused, local-only
// draft field may continue receiving input. Denied reads unmount the task.
export function TaskAccessCheck({checking,children}:{checking?:boolean;children:ReactNode}) {
  const outer = useContext(TaskAccessContext);
  const [writing,setWriting] = useState(false);
  function pause(event:SyntheticEvent) {
    if (!checking) return;
    if (event.type !== "submit" && event.target instanceof HTMLElement && event.target.hasAttribute("data-local-answer")) return;
    event.preventDefault();
    event.stopPropagation();
  }
  return <div style={{display:"contents"}} aria-busy={checking} inert={checking && !writing}
    onFocusCapture={event=>setWriting(event.target.hasAttribute("data-local-answer"))}
    onBlurCapture={()=>setWriting(false)}
    onClickCapture={pause} onSubmitCapture={pause} onKeyDownCapture={pause}>
    <TaskAccessContext.Provider value={outer || !!checking}>{children}</TaskAccessContext.Provider>
  </div>;
}

export function TaskRound({ delivery: d, hideStatus, compact }: { delivery: PracticeDelivery; compact?: boolean; hideStatus?: boolean }) {
  const ctx = useContext(RoundContext);
  if (!ctx) return null;
  const items = ctx.items
    .map((row) =>
      row.id === d.id ? { ...row, started: d.started, latest: d.latest } : row,
    )
    .sort(roundOrder);
  const current = items[0],
    active = items.find((row) => row.id === d.id);
  if (!active || !current) return null;
  const old = active.id !== current.id;
  const due = items
    .slice(1)
    .filter((x) => !x.latest || x.latest.status === "needs_revision").length;
  return (
    <div className="cw-round" data-history={old}>
      {items.length === 1 ? (
        !compact && <span>第 {active.roundNumber ?? 1} 轮</span>
      ) : (
        <label>
          <span>
            第 {active.roundNumber} 轮 · {old ? "历史" : "当前"}
          </span>
          <select
            aria-label="切换任务轮次"
            value={active.id}
            onChange={(e) => ctx.open(e.target.value)}
          >
            {items.map((row, i) => (
              <option key={row.id} value={row.id}>
                第 {row.roundNumber} 轮 · {i ? "历史" : "当前"} ·{" "}
                {studentTaskStatus(row)} ·{" "}
                {stamp.format(new Date(row.roundOpenedAt ?? row.publishedAt))}
              </option>
            ))}
          </select>
        </label>
      )}
      {(!compact || items.length > 1) && <span>题面 v{d.revision}</span>}
      {!hideStatus && <strong>{d.blocked ? "暂不可作答" : studentTaskStatus(active)}</strong>}
      {old ? (
        <button type="button" onClick={() => ctx.open(current.id)}>
          返回当前轮次
        </button>
      ) : due > 0 ? (
        <span>历史待补交 {due}</span>
      ) : null}
    </div>
  );
}
