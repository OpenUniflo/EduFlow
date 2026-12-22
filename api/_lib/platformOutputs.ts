import {planCPreview} from "./planCPreview.js";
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

/** Platform practice context is a read projection. Never open an output scope,
 * read a student's answer, or pass through a browser-supplied description. */
export async function readPlatformPractice(client:SupabaseClient,server:SupabaseClient,actor:string,
  courseId:string,taskId:string) {
  if(!planCPreview())throw missing();
  const course=await client.from("courses").select("title,revision")
    .eq("id",courseId).eq("lifecycle","published").eq("course_type","standard").eq("class_scoped",false).maybeSingle();
  const visible=dataOrThrow(course.data,course.error,"Practice course");
  if(!visible)throw missing();
  const task=await client.from("course_assignments").select("title,description,acceptance_criteria,output_contract")
    .eq("course_id",courseId).eq("id",taskId).maybeSingle();
  const row=dataOrThrow(task.data,task.error,"Practice assignment");
  if(!row)throw missing();
  const {eligibility}=await readAssignmentEligibility(client,actor,courseId,taskId);
  const links=row.output_contract?outputContractSchema.parse(row.output_contract).references:[];
  let inputs:{input:string;required:boolean;available:boolean|null}[]=links.map(({input,required})=>({input,required,available:null}));
  if(links.length && !eligibility.reason){
    const availability=await server.rpc("platform_input_availability",{p_actor:actor,p_course:courseId,p_task:taskId});
    const values=dataOrThrow(availability.data as {input:string;available:boolean}[]|null,availability.error,"Available practice inputs");
    inputs=inputs.map(link=>({...link,available:values?.find(r=>r.input===link.input)?.available??null}));
  }
  const criteria=z.array(z.string()).safeParse(row.acceptance_criteria);
  return {course:visible.title,revision:visible.revision,task:row.title,description:row.description?.slice(0,3000),
    criteria:criteria.success?criteria.data.slice(0,20).map(text=>text.slice(0,500)):[],
    prerequisiteBlock:eligibility.reason??null,inputs};
}
