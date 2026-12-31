import {editionReadings} from "./platformReading.js";
import {practiceStates,practiceFactsById,type PracticeState} from "./platformPractice.js";
import {learnerEdition,type PlatformEdition} from "./platformEdition.js";
import type {SupabaseClient} from "@supabase/supabase-js";
import {coursePositions} from "../../src/features/learning/state/pointProgress.js";
import {completionCriterion} from "../../src/shared/learning/assignmentCompletion.js";
import {fetchAllNavigationRows as allRows} from "./rowChunks.js";
import {readSegmentMicro} from "./segmentMicro.js";
import {practicePlacement} from "../../src/shared/learning/practicePlacement.js";
import {practiceGaps} from "../../src/shared/learning/assignmentEligibility.js";
import type {SelectedRoute} from "../../src/shared/learning/routePlanning.js";
import {planCPreview} from "./planCPreview.js";
import {dataOrThrow} from "./query.js";

export function assignmentFields(fields:string) {
  return planCPreview() ? fields+",point_placement,completion_criterion" : fields;
}

type PracticeRead={edition?:PlatformEdition;states:PracticeState[]};

/** The selected edition owns its targets. Never refill an old edition from
 * the live catalog. Only pre-edition courses use the learner's RLS query. */
export async function originalKnowledgeTargets(client:SupabaseClient,courseId:string,edition?:PlatformEdition){
  if(edition?.course_map || !planCPreview())return;
  const rows=edition ? edition.content.course_target_knowledge??[] :
    await allRows(client.from("course_target_knowledge").select("course_id,knowledge_id,required")
      .eq("course_id",courseId).order("knowledge_id"),"Read original course targets");
  return rows.map(row=>({courseId:String(row.course_id),nodeId:String(row.knowledge_id),required:row.required===true}));
}

/** Scope comes from the selected server route. Only read facts visible to the learner. */
export async function routePointAccess(client:SupabaseClient,userId:string,courseId:string,
  route: Pick<SelectedRoute,"selectedNodeIds"|"prerequisiteEdges">,
  states: readonly Record<string,unknown>[],read?:PracticeRead) {
  const edition=read ? read.edition : await learnerEdition(client,userId,courseId);
  const ids = [...route.selectedNodeIds];
  const [tasks,coverages,statuses,micro,targetKnowledge] = await Promise.all([
    edition?.content.course_assignments ?? allRows(client.from("course_assignments").select(assignmentFields("id"))
      .eq("course_id",courseId).order("id"),"Practice positions"),
    edition?.content.assignment_coverages ?? allRows(client.from("assignment_coverages").select("assignment_id,node_id,required")
      .eq("course_id",courseId).order("id"),"Practice coverage"),
    read?.states??practiceStates(client,userId,courseId,edition),
    readSegmentMicro(client,userId,courseId,ids,edition?.revision),
    originalKnowledgeTargets(client,courseId,edition),
  ]);
  return coursePositions({ revision:edition?.revision,readings:await editionReadings(userId,edition),
    actor:userId,release:courseId,editionMap:edition?.course_map,targetKnowledge,
    ids, edges:route.prerequisiteEdges, micro,taskFacts:practiceFactsById(statuses),
    knowledge:new Map(states.map(row=>[String(row.node_id),String(row.status)])),
    statuses:new Map(statuses.map(row=>[String(row.assignment_id),String(row.status)])),
    assignments:tasks.map(row=>({id:String(row.id),pointPlacement:practicePlacement(row.point_placement),
      completionCriterion:completionCriterion(row.completion_criterion)})),
    coverages:coverages.map(row=>({assignmentId:String(row.assignment_id),nodeId:String(row.node_id),required:row.required===true})),
  });
}

export async function selectedCoursePoints(client:SupabaseClient,userId:string,courseId:string,read?:PracticeRead) {
  const {inspectCourseRoute,teachingRoute}=await import("./routePlanning.js");
  const {plan,data:{input,states}}=await inspectCourseRoute(client,userId,courseId);
  if (!plan.valid) return;
  return routePointAccess(client,userId,courseId,teachingRoute(input,plan.route),states,read);
}

export async function allowedPracticePoints(client:SupabaseClient,userId:string,courseId:string,read?:PracticeRead) {
  return (await selectedCoursePoints(client,userId,courseId,read))?.accessible ?? new Set<string>();
}

/** A single snapshot for all positions of the requested task. A malformed
 * placement or a conflicting assessment mapping never makes a task eligible. */
export async function assignmentPointGate(client:SupabaseClient,userId:string,courseId:string,
  assignmentId:string, covered:readonly string[],read?:PracticeRead & {acquired?:ReadonlySet<string>}) {
  if (!planCPreview()) return;
  const edition=read ? read.edition : await learnerEdition(client,userId,courseId);
  const result=edition ? {data:edition.content.course_assignments.find(row=>row.id===assignmentId)??null,error:null} : await client.from("course_assignments").select("point_placement")
    .eq("course_id",courseId).eq("id",assignmentId).maybeSingle();
  const row=dataOrThrow(result.data,result.error,"Practice placement");
  const point=practicePlacement(row?.point_placement);
  const denied = {placed:false, blocked:true, pendingMicro:false,positionIssue:"damaged" as const,missingPoints:undefined};
  if (row?.point_placement != null && (!point || covered.length)) return denied;
  if (point) {
    const coverage=edition ? {data:edition.content.curriculum_coverages.find(c=>c.node_id===point.nodeId)??null,error:null} : await client.from("curriculum_coverages").select("node_id")
      .eq("course_id",courseId).eq("node_id",point.nodeId).limit(1).maybeSingle();
    if (!dataOrThrow(coverage.data,coverage.error,"Practice point position")) return denied;
  }
  const ids = point ? [point.nodeId] : covered;
  if (!ids.length) return {...denied,positionIssue:"missing" as const};
  const scope = await selectedCoursePoints(client,userId,courseId,read);
  if (!scope) return denied;
  const blocked=(id:string)=>!scope.accessible.has(id);
  const pending=(id:string)=>!!scope.positions.get(id)?.microDue;
  const titles=edition?.course_map && new Map(edition.course_map.chapters.flatMap(ch=>ch.nodes.map(n=>[n.id,n.title] as const)));
  const missingPoints=titles && practiceGaps(ids,titles,{
    blocked,pending,missing:id=>!point && read?.acquired?.has(id)===false,
  });
  return {placed:!!point, positionIssue:undefined, blocked:ids.some(blocked),
    pendingMicro:ids.some(pending),missingPoints:missingPoints??undefined};
}
