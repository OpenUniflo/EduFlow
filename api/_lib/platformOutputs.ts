import {definitionContext} from "../../src/features/course/classroom/labels.js";
import {assistantEvaluation} from "./assistantEvaluation.js";
import {practiceDestination} from "../../src/shared/learning/practiceLink.js";
import {platformEditions} from "./platformEdition.js";
import {planCPreview} from "./planCPreview.js";
import type {SupabaseClient} from "@supabase/supabase-js";
import {isDeepStrictEqual} from "node:util";
import {z} from "zod";
import {requirePublishedCourse} from "./courseMembership.js";
import {readAssignmentEligibility} from "./assignmentEligibility.js";
import {ApiError} from "./http.js";
import {dataOrThrow} from "./query.js";
import {outputContractSchema,practiceActionNote} from "../../src/features/course/learningPoints/outputContract.js";
import {readInputAvailability} from "./practiceInputAvailability.js";
import {settingsSchema} from "../../src/features/course/classroom/practiceSettings.js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";

export const missingPlatformOutput=()=>new ApiError(404,"output_not_found","没有可访问的课程成果。");
export const inputSelection=z.record(z.string().min(1).max(180),z.uuid());

async function outputAssignment(client:SupabaseClient,server:SupabaseClient,actor:string,courseId:string,taskId:string){
  const edition=(await platformEditions(server,actor,[courseId])).get(courseId);
  const query=edition ? {data:edition.content.course_assignments.find(a=>a.id===taskId),error:null}
    : await client.from("course_assignments")
      .select("id,title,mode,description,acceptance_criteria,workflow_template_id,practice_settings,output_contract")
      .eq("course_id",courseId).eq("id",taskId).maybeSingle();
  const row=dataOrThrow(query.data,query.error,"Output contract");
  if(!row)throw missingPlatformOutput();
  return {edition,row};
}

// Use the authenticated client for course and task visibility. The service
// client resolves only the learner's private output scope.
export async function platformOutputTask(client:SupabaseClient,server:SupabaseClient,actor:string,
  scope:{id:string}|{course:string;task:string}) {
  const saved="id" in scope ? await server.rpc("platform_output_task",{p_actor:actor,p_delivery:scope.id}).maybeSingle() : undefined;
  const row=saved ? dataOrThrow(saved.data as {course_id:string;task_id:string;release_id:string;contract:unknown}|null,saved.error,"Practice output scope") : undefined;
  if("id" in scope && !row)throw missingPlatformOutput();
  const courseId="course" in scope?scope.course:row!.course_id;
  const taskId="task" in scope?scope.task:row!.task_id;
  await requirePublishedCourse(client,courseId);
  const {row:assignment}=await outputAssignment(client,server,actor,courseId,taskId);
  if(!assignment || !assignment.output_contract || (row && !isDeepStrictEqual(row.contract,assignment.output_contract)))throw missingPlatformOutput();
  const contract=outputContractSchema.parse(assignment.output_contract);
  const settings=assignment.mode==="workflow" && assignment.practice_settings?settingsSchema.parse(assignment.practice_settings):{minimumRuns:0,cases:[]};
  const task:PracticeTask={
    id:taskId,courseId,courseTitle:"",title:String(assignment.title),mode:assignment.mode==="workflow"?"workflow":"instruction",
    workflowTemplateId:String(assignment.workflow_template_id??""),description:"",requirements:[],expectedOutput:"",
    acceptanceCriteria:[],knowledge:[],materials:[],prerequisites:[],...settings,outputContract:contract
  };
  const {eligibility}=await readAssignmentEligibility(client,actor,courseId,taskId);
  if("id" in scope && row)return {id:scope.id,releaseId:row.release_id,task,blocked:eligibility.reason};
  if(eligibility.reason)throw new ApiError(409,"practice_locked",eligibility.reason);
  const result=await server.rpc("open_platform_outputs",{p_actor:actor,p_course:courseId,p_task:taskId}).maybeSingle();
  if(result.error?.code==="42501")throw new ApiError(409,"practice_not_started","请先开始本次实践。");
  const opened=dataOrThrow(result.data as {id:string;release_id:string}|null,result.error,"Open practice outputs");
  if(!opened)throw missingPlatformOutput();
  return {id:opened.id,releaseId:opened.release_id,task,blocked:null};
}

/** A read projection only. Never open an output scope or expose private
 * values or browser-supplied descriptions in the assistant's context. */
export async function readPlatformPractice(client:SupabaseClient,server:SupabaseClient,actor:string,
  courseId:string,taskId:string) {
  if(!planCPreview())throw missingPlatformOutput();
  const course=await client.from("courses").select("title,revision")
    .eq("id",courseId).eq("lifecycle","published").eq("course_type","standard").eq("class_scoped",false).maybeSingle();
  const visible=dataOrThrow(course.data,course.error,"Practice course");
  if(!visible)throw missingPlatformOutput();
  const {edition,row}=await outputAssignment(client,server,actor,courseId,taskId);
  const {eligibility}=await readAssignmentEligibility(client,actor,courseId,taskId);
  const outputContract=row.output_contract?outputContractSchema.parse(row.output_contract):undefined;
  const settings=row.mode==="workflow" && row.practice_settings ? settingsSchema.safeParse(row.practice_settings) : undefined;
  const task={
    id:taskId,courseId,mode:row.mode==="workflow"?"workflow" as const:"instruction" as const,
    ...(settings?.success ? settings.data : {}),outputContract,
  };
  const inputs=await readInputAvailability(server,actor,task,eligibility.canInspectInputStatus && !settings?.error);
  const latest=await client.from("learning_attempts").select("id,submitted_at").eq("user_id",actor)
    .eq("course_id",courseId).eq("assignment_id",taskId).is("action_run_id",null).is("withdrawn_at",null)
    .order("attempt_number",{ascending:false}).limit(1).maybeSingle();
  const attempt=dataOrThrow(latest.data,latest.error,"Practice receipt");
  const receipt=attempt?{submittedAt:attempt.submitted_at,
    path:practiceDestination({kind:"platform",courseId,assignmentId:taskId,attemptId:attempt.id}),
    evaluation:await assistantEvaluation(client,actor,attempt.id)}:null;
  const criteria=z.array(z.string()).safeParse(row.acceptance_criteria);
  return {...definitionContext(row.practice_settings),receipt,course:String(edition?.content.courses.title??visible.title),revision:edition?.revision??visible.revision,task:String(row.title),description:String(row.description??"").slice(0,3000),
    criteria:criteria.success?criteria.data.slice(0,20).map(text=>text.slice(0,500)):[],
    prerequisiteBlock:eligibility.reason??null,actionNote:practiceActionNote(eligibility,task),inputs};
}
