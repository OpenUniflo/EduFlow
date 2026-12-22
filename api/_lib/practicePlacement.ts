import type {SupabaseClient} from "@supabase/supabase-js";
import {accessiblePracticePoints,practicePlacement} from "../../src/shared/learning/practicePlacement.js";
import {planCPreview} from "./planCPreview.js";
import {dataOrThrow} from "./query.js";

export function assignmentFields(fields:string) {
  return planCPreview() ? fields+",point_placement,completion_criterion" : fields;
}

export async function allowedPracticePoints(client:SupabaseClient,userId:string,courseId:string) {
  const {inspectCourseRoute}=await import("./routePlanning.js");
  const {plan,data:{states}}=await inspectCourseRoute(client,userId,courseId);
  if(!plan.valid)return new Set<string>();
  const route=plan.route;
  return accessiblePracticePoints(route.selectedNodeIds,
    new Map(states.map(row=>[String(row.node_id),String(row.status)])),route.prerequisiteEdges);
}

export async function verifiedPracticePoint(client:SupabaseClient,userId:string,courseId:string,assignmentId:string) {
  if(!planCPreview())return false;
  const result=await client.from("course_assignments").select("point_placement")
    .eq("course_id",courseId).eq("id",assignmentId).maybeSingle();
  const row=dataOrThrow(result.data,result.error,"Practice placement");
  const point=practicePlacement(row?.point_placement);
  if(!point)return false;
  const coverage=await client.from("curriculum_coverages").select("node_id")
    .eq("course_id",courseId).eq("node_id",point.nodeId).limit(1).maybeSingle();
  return dataOrThrow(coverage.data,coverage.error,"Practice point position")
    && (await allowedPracticePoints(client,userId,courseId)).has(point.nodeId) ? point : false;
}
