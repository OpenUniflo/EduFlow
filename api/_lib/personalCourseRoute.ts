import type { SupabaseClient } from '@supabase/supabase-js';
import { readCurrentRoutePlan, teachingRoute } from './routePlanning.js';
import { ApiError } from './http.js';

/** Execution always replans active constraints against current authenticated inputs. */
export async function readPersonalCourseRoute(client: SupabaseClient, userId: string, courseId: string) {
  const { plan, activeVersion, data: { input, nodes, states } } = await readCurrentRoutePlan(client, userId, courseId);
  if (!plan.valid) throw new ApiError(422, 'route_constraints_conflict', '当前路线需要重新确认。', { conflicts: plan.conflicts });
  const route = teachingRoute(input, plan.route);
  const members = new Set(route.selectedNodeIds);
  const saved = activeVersion.snapshot.studyPlan;
  const adoptedStudyPlan = saved ? {version: activeVersion.versionNumber, proved: saved.proved.length, remaining: saved.remaining.length} : undefined;
  return { route, adoptedStudyPlan, evidenceExcluded:activeVersion.snapshot.studyPlan?.excludedNodes ?? [], activeVersionId: activeVersion.id, nodes: nodes.filter(row => members.has(String(row.id))), states: states.filter(row => members.has(String(row.node_id))) };
}
