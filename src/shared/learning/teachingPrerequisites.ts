/** Instructional readiness only; this is never evidence of mastery. */
export function satisfiesTeachingPrerequisite(status: string | undefined): boolean {
  return status === "learned" || status === "practicing" || status === "mastered";
}

/** Shared readiness predicate for existing Micro execution and action availability. */
export function hasUnmetHardPrerequisite(nodeId: string, acquiredIds: ReadonlySet<string>, edges: readonly { source: string; target: string; strength: string }[]): boolean {
  return !acquiredIds.has(nodeId) && edges.some(edge => edge.strength === 'hard' && edge.target === nodeId && !acquiredIds.has(edge.source));
}

export type TeachingCondition =
  | { kind:"completed" }
  | { kind:"mastered" }
  | { kind:"accepted"; taskId:string };
export type TeachingEdge = {
  source:string; target:string; strength?:string; condition?:TeachingCondition;
};

/** Only completion depends on the source's own course prerequisites.
 * Mastery and a named pass are independent facts. No output is consulted. */
export function teachingGaps(edges: readonly TeachingEdge[], facts:{
  completed:ReadonlySet<string>; mastered:ReadonlySet<string>;
  accepted:ReadonlyMap<string,ReadonlySet<string>>; external?:readonly string[];
}) {
  const blocked = new Set(facts.external);
  const sources = new Map<string, Set<string>>();
  function block(target:string,source:string) {
    const ids = sources.get(target) ?? new Set<string>();
    ids.add(source);
    sources.set(target,ids);
    blocked.add(target);
  }
  const successors = new Map<string,string[]>();
  for (const edge of edges) {
    if (edge.strength === "soft") continue;
    const condition = edge.condition ?? {kind:"completed"};
    if (edge.strength !== "hard") block(edge.target,edge.source);
    if (condition.kind === "completed") {
      const targets = successors.get(edge.source) ?? [];
      targets.push(edge.target);
      successors.set(edge.source,targets);
      if (!facts.completed.has(edge.source)) block(edge.target,edge.source);
    } else if (condition.kind === "mastered") {
      if (!facts.mastered.has(edge.source)) block(edge.target,edge.source);
    } else if (condition.kind !== "accepted" || !facts.accepted.get(edge.source)?.has(condition.taskId)) {
      block(edge.target,edge.source);
    }
  }
  for (const id of blocked) for (const target of successors.get(id) ?? []) block(target,id);
  return {blocked, sources};
}
