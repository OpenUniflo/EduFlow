import type { SupabaseClient } from "@supabase/supabase-js";
import { readNavigationDecision } from "./navigationDecision.js";
import { ApiError } from "./http.js";
import type { RouteVersion } from "../../src/shared/learning/routeVersion.js";
import type { PersonalLearningPlan } from "../../src/shared/learning/personalLearning.js";
import type { readRouteInput } from "./routePlanning.js";

export async function evidenceRoute(client:SupabaseClient,owner:string,course:string,active:RouteVersion,
  input:Awaited<ReturnType<typeof readRouteInput>>["input"]) {
  const decision=await readNavigationDecision(client,owner,course);
  const goal=decision.personalLearning.find(item=>!item.assignmentId);
  if(!goal?.steps.length)throw new ApiError(422,"no_course_standards","当前课程还没有可核对的标准。");
  return projectEvidenceRoute(goal, active, input);
}

export function projectEvidenceRoute(goal: PersonalLearningPlan, active: Pick<RouteVersion,"constraints"> & {snapshot: Pick<RouteVersion["snapshot"],"studyPlan" | "selectedNodeIds">},
  input: Pick<Awaited<ReturnType<typeof readRouteInput>>["input"], "prerequisiteEdges" | "enablesEdges">) {
  const byNode=new Map<string,typeof goal.steps>();
  for(const step of goal.steps)byNode.set(step.nodeId,[...(byNode.get(step.nodeId)??[]),step]);
  const previous=new Set(active.snapshot.studyPlan?.excludedNodes ?? []);
  const manual=active.constraints.excludeNodeIds.filter(id=>!previous.has(id));
  const routeNodes = new Set([...active.snapshot.selectedNodeIds, ...byNode.keys()]);
  const supports = new Set([...input.prerequisiteEdges, ...(input.enablesEdges ?? [])]
    .filter(edge => routeNodes.has(edge.target)).map(edge => edge.source));
  const excludedNodes=[...byNode].filter(([node,steps])=>!supports.has(node) && !active.constraints.includeNodeIds.includes(node) &&
    steps.every(step=>Boolean(step.proof))).map(([node])=>node).sort();
  const studyPlan={
    excludedNodes,
    proved:goal.steps.flatMap(step=>step.proof?[{nodeId:step.nodeId,id:step.criterionId,version:step.version,source:step.proof.id}]:[]),
    remaining:goal.studyRoute ?? [],
  };
  return {studyPlan,constraints:{includeNodeIds:active.constraints.includeNodeIds,excludeNodeIds:[...new Set([...manual,...excludedNodes])].sort()}};
}
