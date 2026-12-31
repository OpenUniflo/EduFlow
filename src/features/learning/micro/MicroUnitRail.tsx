import { Check } from "lucide-react";
import type { MicroLearningPath, MicroLearningRepository, MicroUnitProgress } from "./microLearning";
import "./microImmersive.css";

/** Read-only unit rail. It mirrors persisted progress; it never writes completion. */
export function MicroUnitRail({ path, currentUnitId, repository, actionUnits, saveNote }: {
  path: MicroLearningPath;
  currentUnitId?: string;
  saveNote?: string;
  actionUnits?: ReadonlyMap<string, MicroUnitProgress["status"]>;
  repository: Pick<MicroLearningRepository, "getUnitProgress">;
}) {
  return (
    <nav className="ef-micro-rail" aria-label="单元路径">
      <div className="ef-micro-rail-head">
        <span>{path.title}</span>
        <small>{path.units.length} 个单元 · 约 {path.estimatedMinutes} 分钟</small>
      </div>
      <ol>
        {path.units.map((unit, index) => {
          const status = actionUnits ? actionUnits.get(unit.id) : repository.getUnitProgress(unit.id)?.status;
          const complete = status === "completed";
          const current = unit.id === currentUnitId;
          return (
            <li key={unit.id} className={current ? "is-current" : complete ? "is-done" : ""}>
              <span className="ef-micro-rail-index" aria-hidden="true">{complete ? <Check size={13} /> : index + 1}</span>
              <span className="ef-micro-rail-copy">
                <strong>{unit.title}</strong>
                <small>{complete ? "已完成" : current || status === "in_progress" ? "进行中" : "未开始"} · {unit.estimatedMinutes} 分钟</small>
              </span>
            </li>
          );
        })}
      </ol>
      {saveNote && <p className="ef-micro-rail-note" role="status">{saveNote}</p>}
    </nav>
  );
}
