import type { SupabaseClient } from '@supabase/supabase-js';
import { inspectCourseRoute, readCurrentRoutePlan, teachingRoute } from './routePlanning.js';
import { ApiError } from './http.js';

/** Execution always replans active constraints against current authenticated inputs. */
export async function readPersonalCourseRoute(client: SupabaseClient, userId: string, courseId: string) {
  const current = await readCurrentRoutePlan(client, userId, courseId);
  return {...projectPersonalRoute(current),activeVersionId:current.activeVersion.id};
}

export async function inspectPersonalCourseRoute(client: SupabaseClient,userId:string,courseId:string){
  return projectPersonalRoute(await inspectCourseRoute(client,userId,courseId));
}

function projectPersonalRoute({plan,activeVersion,data:{input,nodes,states}}:Awaited<ReturnType<typeof inspectCourseRoute>>){
  if (!plan.valid) throw new ApiError(422, 'route_constraints_conflict', '当前路线需要重新确认。', { conflicts: plan.conflicts });
  const route = teachingRoute(input, plan.route);
  const members = new Set(route.selectedNodeIds);
  const saved = activeVersion?.snapshot.studyPlan;
  const adoptedStudyPlan = saved && activeVersion ? {version: activeVersion.versionNumber, proved: saved.proved.length, remaining: saved.remaining.length} : undefined;
  return { route, adoptedStudyPlan, evidenceExcluded:saved?.excludedNodes ?? [], nodes: nodes.filter(row => members.has(String(row.id))), states: states.filter(row => members.has(String(row.node_id))) };
}
