import { createContext, useContext, useState, type ReactNode, type SyntheticEvent } from "react";
import type { PracticeDelivery, StudentDelivery } from "./model";
import { roundOrder, studentTaskStatus } from "./studentCourseTasks";
import "./taskRound.css";

export const RoundContext = createContext<{
  items: StudentDelivery[];
  open(id: string): void;
  acceptBack?(event?: React.MouseEvent):boolean;
} | null>(null);
const stamp = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

// While a read refreshes, keep this exact task visible but pause actions,
// including controls rendered through a portal. Only a focused, local-only
// draft field may continue receiving input. Denied reads unmount the task.
export function TaskAccessCheck({checking,children}:{checking?:boolean;children:ReactNode}) {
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
    {children}
  </div>;
}

export function TaskRound({ delivery: d }: { delivery: PracticeDelivery }) {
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
        <span>第 {active.roundNumber ?? 1} 轮</span>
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
      <span>题面 v{d.revision}</span>
      <strong>{studentTaskStatus(active)}</strong>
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
