import type { StudentDelivery } from "./model";
import { roundLabel, studentTaskStatus } from "./studentCourseTasks";

export function ClassroomTaskHistory({ deliveries, onOpen }: {
  deliveries: readonly StudentDelivery[];
  onOpen(delivery: StudentDelivery): void;
}) {
  if (!deliveries.length) return null;
  return <details className="ef-imm-classroom-history">
    <summary>历史发放 · {deliveries.length}</summary>
    {deliveries.map(delivery => <button type="button" key={delivery.id} className="ef-imm-detail-link" onClick={() => onOpen(delivery)}>
      {delivery.choiceLabel ?? delivery.title} · {roundLabel(delivery)} · {studentTaskStatus(delivery)} · {new Date(delivery.roundOpenedAt??delivery.publishedAt).toLocaleString("zh-CN")}
    </button>)}
  </details>;
}
