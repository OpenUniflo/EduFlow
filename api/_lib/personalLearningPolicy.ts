import { personalLearningReason, planPersonalLearning, type PersonalLearningGoal } from "../../src/shared/learning/personalLearning.js";

type Candidate = { id: string; revision:number; activityCount?:number; kind: string; previousFailure: boolean };
export type Ranker = {
  version: string;
  shadow?: boolean;
  select(candidates: Candidate[], signal: AbortSignal): Promise<string>;
};
type Policies = { node?: Ranker; activity?: Ranker };
type Trace = {
  candidates: string[];
  revisions: Record<string,number>;
  configured: string;
  effective: string;
  selected: string;
  shadow?: string;
  fallback?: string;
};

async function select(candidates: Candidate[], baseline: string, ranker?: Ranker, timeout = 700): Promise<Trace> {
  const trace: Trace = { candidates: candidates.map(item => item.id), revisions:Object.fromEntries(candidates.map(item=>[item.id,item.revision])), configured: ranker?.version ?? "rule-v1",
    effective: "rule-v1", selected: candidates.length ? baseline : "" };
  if (!ranker || !candidates.length) return trace;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("timeout")); }, timeout);
    });
    const id = await Promise.race([ranker.select(candidates, controller.signal), deadline]);
    if (!trace.candidates.includes(id)) return { ...trace, fallback: "invalid_candidate" };
    if (ranker.shadow) return { ...trace, shadow: id };
    return { ...trace, selected: id, effective: ranker.version };
  } catch {
    return { ...trace, fallback: controller.signal.aborted ? "timeout" : "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

export function configuredPolicies(): Policies {
  const forLayer = (prefix: string): Ranker | undefined => {
    const url = process.env[prefix + "_URL"];
    const version = process.env[prefix + "_VERSION"];
    if (!url || !version) return undefined;
    return { version, shadow: process.env[prefix + "_MODE"] !== "active",
      async select(candidates, signal) {
        const response = await fetch(url, { method: "POST", redirect: "error", signal,
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, candidates }) });
        if (!response.ok) throw new Error("ranking unavailable");
        const result=await response.json();
        const candidate=candidates.find(item=>item.id===result.selected && item.revision===result.revision);
        return candidate?.id ?? "";
      } };
  };
  return { node: forLayer("EDUFLOW_NODE_POLICY"), activity: forLayer("EDUFLOW_ACTIVITY_POLICY") };
}

export async function rankPersonalLearning(goal: PersonalLearningGoal, policies: Policies, timeout?: number) {
  const plan = planPersonalLearning(goal);
  const eligible = plan.steps.filter(item => !item.proof && !item.blocked && item.activities.length);
  const node = await select(eligible.map(item => ({ id: item.criterionId, revision:item.version, activityCount:item.activities.length, kind: item.nodeId,
    previousFailure: item.latest?.passed === false || item.practiceNeedsSupport === true })), plan.current?.criterionId ?? "", policies.node, timeout);
  const current = eligible.find(item => item.criterionId === node.selected) ?? plan.current;
  const activity = await select((current?.activities ?? []).map(item => ({ id: item.pathId, revision:item.revision, kind: item.purpose,
    previousFailure: current?.latest?.passed === false || current?.practiceNeedsSupport === true })), current?.recommended?.pathId ?? "", policies.activity, timeout);
  if (current) {
    current.recommended = current.activities.find(item => item.pathId === activity.selected);
    plan.steps = [...plan.steps.filter(item => item.proof), current, ...plan.steps.filter(item => !item.proof && item !== current)];
    plan.reason = personalLearningReason(plan.steps, current);
    plan.current = current;
  }
  const studyRoute = plan.steps.filter(step => !step.proof).map(step => ({
    nodeId:step.nodeId,criterionId:step.criterionId,version:step.version,activityId:step.recommended?.pathId
  }));
  return { ...plan, studyRoute, strategies: { node, activity } };
}
