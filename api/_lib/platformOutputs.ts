import type {SupabaseClient} from "@supabase/supabase-js";
import {isDeepStrictEqual} from "node:util";
import {z} from "zod";
import {requirePublishedCourse} from "./courseMembership.js";
import {readAssignmentEligibility} from "./assignmentEligibility.js";
import {ApiError} from "./http.js";
import {dataOrThrow} from "./query.js";
import {outputContractSchema} from "../../src/features/course/learningPoints/outputContract.js";
import {settingsSchema} from "./classPractice.js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";

const missing=()=>new ApiError(404,"output_not_found","没有可访问的课程成果。");
export const inputSelection=z.record(z.string().min(1).max(180),z.uuid());

// Use the authenticated client for course and task visibility. The service
// client resolves only the learner's private output scope.
export async function platformOutputTask(client:SupabaseClient,server:SupabaseClient,actor:string,
  scope:{id:string}|{course:string;task:string}) {
  const saved="id" in scope ? await server.rpc("platform_output_task",{p_actor:actor,p_delivery:scope.id}).maybeSingle() : undefined;
  const row=saved ? dataOrThrow(saved.data as {course_id:string;task_id:string;release_id:string;contract:unknown}|null,saved.error,"Practice output scope") : undefined;
  if("id" in scope && !row)throw missing();
  const courseId="course" in scope?scope.course:row!.course_id;
  const taskId="task" in scope?scope.task:row!.task_id;
  await requirePublishedCourse(client,courseId);
  const query=await client.from("course_assignments")
    .select("id,title,mode,workflow_template_id,practice_settings,output_contract")
    .eq("course_id",courseId).eq("id",taskId).maybeSingle();
  const assignment=dataOrThrow(query.data,query.error,"Output contract");
  if(!assignment || !assignment.output_contract || (row && !isDeepStrictEqual(row.contract,assignment.output_contract)))throw missing();
  const contract=outputContractSchema.parse(assignment.output_contract);
  const settings=assignment.practice_settings?settingsSchema.parse(assignment.practice_settings):{minimumRuns:0,cases:[]};
  const task:PracticeTask={
    id:taskId,courseId,courseTitle:"",title:assignment.title,mode:assignment.mode,
    workflowTemplateId:assignment.workflow_template_id??"",description:"",requirements:[],expectedOutput:"",
    acceptanceCriteria:[],knowledge:[],materials:[],prerequisites:[],...settings,outputContract:contract
  };
  const {eligibility}=await readAssignmentEligibility(client,actor,courseId,taskId);
  if("id" in scope && row)return {id:scope.id,releaseId:row.release_id,task,blocked:eligibility.reason};
  if(eligibility.reason)throw new ApiError(409,"practice_locked",eligibility.reason);
  const result=await server.rpc("open_platform_outputs",{p_actor:actor,p_course:courseId,p_task:taskId}).maybeSingle();
  if(result.error?.code==="42501")throw new ApiError(409,"practice_not_started","请先开始本次实践。");
  const opened=dataOrThrow(result.data as {id:string;release_id:string}|null,result.error,"Open practice outputs");
  if(!opened)throw missing();
  return {id:opened.id,releaseId:opened.release_id,task,blocked:null};
}
