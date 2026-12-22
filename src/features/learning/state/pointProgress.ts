import type { UserKnowledgeStatus } from "./learningState";

/** Only the server resolves these identities, active attempts and verified time windows.
 * A null release is the shared original. Additions use the issued position/round scope. */
type Identity = {
  pointId: string;
  release: string | null;
  stepId: string;
  revision: string;
  contentVersion: string;
  ruleVersion: string;
};
export type Requirement = Identity & {
  required: boolean;
  availability: "closed" | "pending" | "open";
  criterion: "step" | "submitted" | "accepted";
  minimumMs?: number;
  // Explicit, verified source revisions for unchanged steps of this very identity.
  compatible?: readonly string[];
};
export type VerifiedFact = Identity & {
  userId: string;
  completedAt?: number;
  windows?: readonly (readonly [number, number])[];
  receipt?: { status: "submitted" | "accepted" | "needs_revision"; submittedAt: number; acceptedAt?: number; withdrawn?: boolean };
};

export function satisfiesReceipt(status: "submitted" | "accepted" | "needs_revision" | undefined,
  withdrawn: boolean, criterion: "submitted" | "accepted") {
  return !withdrawn && (status === "accepted" || (criterion === "submitted" && status === "submitted"));
}

function validTime(n: number | undefined): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n >= 0;
}

function duration(facts: VerifiedFact[], minimum: number) {
  const intervals = facts.flatMap(f => f.windows ?? []).filter(([a,b]) => validTime(a) && validTime(b) && a < b);
  let end = 0, elapsed = 0;
  let reached = minimum === 0 ? 0 : undefined;
  for (const [start, stop] of intervals.sort(([a],[b]) => a-b)) {
    const from = Math.max(end, start);
    if (stop <= from) continue;
    elapsed += stop-from;
    end = stop;
    if (reached === undefined && elapsed >= minimum) reached = stop - (elapsed-minimum);
  }
  return {elapsed, reached};
}

function evaluate(item: Requirement, facts: VerifiedFact[]) {
  const matches = facts.filter(f => f.stepId === item.stepId && f.release === item.release
    && f.contentVersion === item.contentVersion && f.ruleVersion === item.ruleVersion
    && (f.revision === item.revision || item.compatible?.includes(f.revision)));
  const {elapsed, reached} = duration(matches, item.minimumMs ?? 0);
  const times = matches.map(f => {
    if (item.criterion === "step") return f.completedAt;
    const r = f.receipt;
    if (!r || !satisfiesReceipt(r.status, !!r.withdrawn, item.criterion)) return;
    return item.criterion === "submitted" ? r.submittedAt : r.acceptedAt;
  }).filter(validTime);
  const reason = item.availability !== "open" ? item.availability
    : !times.length ? matches.some(f=>f.receipt && !f.receipt.withdrawn && f.receipt.status==="needs_revision") ? "returned"
      : item.criterion === "accepted" && matches.some(f=>f.receipt && !f.receipt.withdrawn && f.receipt.status==="submitted") ? "review"
      : "missing"
    : reached === undefined ? "duration" : undefined;
  return {stepId:item.stepId, release:item.release, elapsed, reason, participated:matches.length>0,
    completedAt:reason === undefined ? Math.max(Math.min(...times), reached!) : undefined};
}

/** Pure projection. Completion and course recognition never write mastery. */
export function pointProgress(input: {
  userId:string; pointId:string; knowledge?:UserKnowledgeStatus;
  facts: readonly VerifiedFact[]; original:readonly Requirement[];
  course?: { release:string; additions:readonly Requirement[]; grantedAt:number };
}) {
  const facts = input.facts.filter(f => f.userId === input.userId && f.pointId === input.pointId);
  function requirements(items: readonly Requirement[], release:string|null) {
    const seen = new Set<string>();
    return items.flatMap(item => {
      if (item.release !== release || item.pointId !== input.pointId || seen.has(item.stepId)
        || !item.stepId || !item.contentVersion || !item.ruleVersion || !item.revision || !validTime(item.minimumMs ?? 0))
        throw new Error("Invalid learning point requirement");
      seen.add(item.stepId);
      return item.required ? [evaluate(item, facts)] : [];
    });
  }
  const mastered = input.knowledge === "mastered";
  function summarize(items: ReturnType<typeof requirements>) {
    const missing = items.filter(i=>i.reason);
    const completedAt = items.length && !missing.length ? Math.max(...items.map(i=>i.completedAt!)) : undefined;
    const state = !items.length ? "optional" : completedAt !== undefined ? mastered ? "mastered" : "completed"
      : items.some(i=>i.participated) || (input.knowledge && input.knowledge !== "explore") ? "learning" : "not_started";
    const visible = items.filter(i=>i.reason !== "closed");
    return {state, mastered, completedAt, total:visible.length, satisfied:visible.filter(i=>!i.reason),
      pending:visible.filter(i=>i.reason), blocked:visible.length !== items.length,
      next:visible.find(i=>i.reason && i.reason !== "pending" && i.reason !== "review")};
  }
  const original = requirements(input.original,null);
  const base = summarize(original);
  const grant = input.course;
  if (!grant) return {base};
  if (!grant.release || !validTime(grant.grantedAt)) throw new Error("Invalid course grant");
  const scoped = summarize([...original,...requirements(grant.additions,grant.release)]);
  return {base, course:{...scoped, recognizedAt: scoped.completedAt === undefined ? undefined
    : Math.max(grant.grantedAt,scoped.completedAt)}};
}
