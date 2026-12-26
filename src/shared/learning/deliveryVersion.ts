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

export type IssueScope={classId?:string;courseId?:string;releaseId?:string;issuePeers?:unknown};

/** Resolve a task against the learner's authorized deliveries, not the
 * newest delivery on a later visit. A missing or replaced source cannot be
 * substituted. Legacy issuances support only an unambiguous original row. */
export function deliveriesForTask<T extends {id:string;taskId:string;revision:number} & IssueScope>(
  rows:readonly T[],target:T,
) {
  const same=rows.filter(row=>row.revision===target.revision &&
    row.courseId===target.courseId && row.classId===target.classId);
  const selected=new Map<string,T>();
  const own=same.find(row=>row.id===target.id && row.taskId===target.taskId && row.releaseId===target.releaseId);
  if(!own)return selected;
  const peers=own.issuePeers;
  if(peers==null){
    // Do not adopt later publications on behalf of an old, unpaired issue.
    // Synthetic teacher previews also have one row per task, without pins.
    const seen=new Set<string>();
    for(const row of same){
      if(seen.has(row.taskId) || row.issuePeers!=null)selected.delete(row.taskId);
      else selected.set(row.taskId,row);
      seen.add(row.taskId);
    }
  } else if(typeof peers==="object" && !Array.isArray(peers)){
    for(const row of same){
      const pair=Object.prototype.hasOwnProperty.call(peers,row.taskId) &&
        (peers as Record<string,unknown>)[row.taskId];
      if(Array.isArray(pair) && pair.length===2 && row.releaseId &&
        row.id===pair[0] && row.releaseId===pair[1])selected.set(row.taskId,row);
    }
  }
  if(!selected.has(own.taskId))selected.clear();
  selected.set(own.taskId,own);
  return selected;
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
// A teaching prerequisite binding never grants permission to use an output.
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
