/** Rows must already be scoped to one learner, class and course. */
type DeliveryVersion = {
  id: string;
  revision: number;
  publishedAt: string;
  roundNumber?: number;
  roundOpenedAt?: string;
};

function deliveryTime(delivery: DeliveryVersion) {
  const time = Date.parse(delivery.publishedAt);
  return Number.isFinite(time) ? time : 0;
}

export function newestFirst(left: DeliveryVersion, right: DeliveryVersion) {
  return deliveryTime(right) - deliveryTime(left)
    || right.revision - left.revision
    || right.id.localeCompare(left.id);
}

export function roundOrder(a: DeliveryVersion, b: DeliveryVersion) {
  return (
    (b.roundNumber ?? 0) - (a.roundNumber ?? 0) ||
    Date.parse(b.roundOpenedAt ?? b.publishedAt) -
      Date.parse(a.roundOpenedAt ?? a.publishedAt) ||
    b.revision - a.revision ||
    b.id.localeCompare(a.id)
  );
}

// A delivery in the route identifies the map. Only an explicit task link selects a past round.
export function deliveryAt<T extends DeliveryVersion>(rows: readonly T[], revision: number, latestRevision: number) {
  return rows.filter(d => d.revision === revision || (revision === latestRevision && d.revision < revision)).sort(roundOrder)[0];
}

/** A missing receipt in the selected round cannot fall back to a previous pass. */
export function deliveriesForEdition<T extends DeliveryVersion & { taskId: string }>(
  rows: readonly T[], revision: number, grantedRevision = 0,
) {
  const latest = Math.max(grantedRevision, [...rows].sort(newestFirst)[0]?.revision ?? 0);
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const deliveries = grouped.get(row.taskId) ?? [];
    deliveries.push(row);
    grouped.set(row.taskId, deliveries);
  }
  const result = new Map<string, T>();
  for (const [taskId, deliveries] of grouped) {
    const selected = deliveryAt(deliveries, revision, latest);
    if (selected) result.set(taskId, selected);
  }
  return result;
}

export function prerequisiteDeliveries<T extends DeliveryVersion & { taskId: string }>(
  rows: readonly T[], revision: number, prerequisites: readonly string[],
) {
  const selected = deliveriesForEdition(rows, revision);
  return prerequisites.map(taskId => selected.get(taskId)?.id);
}
