import type { CapabilityModel, RouteConstraints, RoutePlan, RouteConflict, SelectedRoute } from './routePlanning';
import type { RouteExecutionStep, RouteExecutionPlan } from './routeExecution';
export type AdoptedStudyPlan = {
  excludedNodes:string[];
  proved:Array<{nodeId:string;id:string;version:number;source:string}>;
  remaining:Array<{nodeId:string;criterionId:string;version:number;activityId?:string}>;
};
export type RouteSnapshot = SelectedRoute & { studyPlan?:AdoptedStudyPlan; valid: boolean; conflicts: RouteConflict[]; titles: Record<string, string>; executionSteps?: RouteExecutionStep[] };
export type ExecutionRoutePlan = RoutePlan & { execution?: RouteExecutionPlan };
export type RouteVersion = {
  id: string; routeId: string; userId: string; courseId: string; versionNumber: number;
  parentVersionId: string | null; source: 'initial' | 'adjustment' | 'restore';
  constraints: RouteConstraints; snapshot: RouteSnapshot; structureFingerprint: string;
  createdAt: string; restoredFromVersionId: string | null;
};
export type RoutePlanView = {
  activeVersion: RouteVersion | null; model: CapabilityModel | null; plan: RoutePlan;
  structureChanged: boolean; versions?: RouteVersion[]; execution?: RouteExecutionPlan;
};
/** The system-created first read is a recommendation until the learner adopts a route. */
export function isRecommendedRoute(version: Pick<RouteVersion, "source"> | null | undefined): boolean {
  return version?.source === "initial";
}
