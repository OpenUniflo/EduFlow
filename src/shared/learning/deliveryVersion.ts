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

// Inputs share the exact edition and round of the consumer (available_output_tasks).
// A prerequisite can use a retained earlier edition. An input cannot.
export function issuedOutputSources(
  rows: readonly (DeliveryVersion & { taskId: string; title: string })[],
  revision: number,
  round: number,
  references: readonly { taskId: string;alternatives?:readonly {taskId:string}[] }[],
) {
  const sources = new Set(references.flatMap(ref => [ref.taskId,...ref.alternatives?.map(a=>a.taskId)??[]]));
  return rows.filter(row => row.revision === revision && row.roundNumber === round && sources.has(row.taskId))
    .map(row => ({ id: row.taskId, title: row.title }));
}

type CourseScope = { classId: string; courseId: string };
type IssuedTask = DeliveryVersion & CourseScope & { taskId: string };

export function issuedTaskKey(d: CourseScope & { taskId: string }) {
  return JSON.stringify([d.classId, d.courseId, d.taskId]);
}

export function currentDeliveries<T extends IssuedTask>(rows: readonly T[]) {
  const scopes = new Map<string, T[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.classId, row.courseId]);
    const scoped = scopes.get(key);
    if (scoped) scoped.push(row);
    else scopes.set(key, [row]);
  }
  return [...scopes.values()].flatMap(scoped => {
    const revision = [...scoped].sort(newestFirst)[0].revision;
    return [...deliveriesForEdition(scoped, revision).values()];
  });
}

/** Resolve only within the authorized course. Never substitute a newer
 * delivery for a missing explicit selection, including on a stale bookmark. */
export function selectDelivery<T extends IssuedTask>(
  rows: readonly T[], scope: CourseScope, revision: number, taskId: string,
  deliveryId?: string, grantedRevision = 0,
) {
  const scoped = rows.filter(row => row.classId === scope.classId && row.courseId === scope.courseId);
  if (deliveryId !== undefined) {
    return scoped.find(row => row.taskId === taskId && row.id === deliveryId);
  }
  return deliveriesForEdition(scoped, revision, grantedRevision).get(taskId);
}
