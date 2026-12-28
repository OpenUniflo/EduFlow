import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReplayObject } from "../../src/features/assistant/replayObjects.js";
import { fetchNavigationRowsByChunks } from "./rowChunks.js";
import { platformEditions, type PlatformEdition } from "./platformEdition.js";
import { createServerSupabase } from "./supabase.js";
import { issuedMicro, permitsIssuedPath } from "./issuedMicro.js";

type ReceiptSource = {
  attempt_id: string;
  course_id: string;
  assignment_id: string;
  action_run_id: string | null;
  revision: string | null;
};
type ReceiptSet = {
  Row: ReceiptSource;
  Result: ReceiptSource[];
  RelationName: "owner_practice_context";
  Relationships: null;
};

function version(actor:string,fields:unknown[]){
  return createHash("sha256").update(JSON.stringify([actor,...fields])).digest("base64url");
}

/** Only the learner's own visible rows contribute to the result. Return an
 * opaque version selector, never content, an authorization or a progress fact.
 * Action history uses the read boundary of GET /edge-actions?runId. */
export async function assistantReferences(client:SupabaseClient,actor:string,targets:ReplayObject[]){
  const pointIds=targets.flatMap(t=>t.kind==="point"?[t.id]:t.kind==="edge"?[t.source,t.target]:[]);
  const edgeIds=targets.flatMap(t=>t.kind==="edge"?[t.id]:[]);
  const paths=targets.flatMap(t=>t.kind==="micro"?[t.id]:t.kind==="action" && t.path?[t.path]:[]);
  const runs=targets.flatMap(t=>t.kind==="action"?[t.id]:[]);
  const attempts=targets.flatMap(t=>t.kind==="action" && t.attempt?[t.attempt]:[]);
  const selected=targets.filter(t=>t.kind==="receipt");
  const [nodes,edges,activities,actions,receipts,originals,results]=await Promise.all([
    fetchNavigationRowsByChunks(pointIds,ids=>client.from("knowledge_nodes")
      .select("id,current_revision_id").eq("status","active").in("id",ids).order("id"),"Assistant point sources"),
    fetchNavigationRowsByChunks(edgeIds,ids=>client.from("knowledge_edges")
      .select("id,source_node_id,target_node_id,relation").eq("lifecycle_status","active")
      .in("id",ids).order("id"),"Assistant relation sources"),
    fetchNavigationRowsByChunks(paths,ids=>client.from("learner_micro_paths")
      .select("id,revision,knowledge_id,course_id,scope").eq("status","published").eq("mode","learn")
      .eq("class_edition",false).in("id",ids).order("id"),"Assistant activity sources"),
    fetchNavigationRowsByChunks(runs,ids=>client.from("edge_action_runs")
      .select("id,course_id,action_id,binding_id,status,execution_version,micro_path_id,assignment_id,target:execution_snapshot->>targetId")
      .eq("user_id",actor).in("id",ids).order("id"),"Assistant Action sources"),
    fetchNavigationRowsByChunks(attempts,ids=>client.from("learning_attempts")
      .select("id,course_id,assignment_id,action_run_id").eq("user_id",actor).is("withdrawn_at",null)
      .in("id",ids).order("id"),"Assistant Action submissions"),
    // Use the same owner, publication and withdrawal checks as the history
    // page. Only the original identifiers are needed, never the task or feedback.
    fetchNavigationRowsByChunks(selected.map(t=>t.id),ids=>createServerSupabase()
      .rpc<ReceiptSet["RelationName"], { p_actor: string; p_attempts: string[] }, ReceiptSet>(
        "owner_practice_context",{p_actor:actor,p_attempts:ids})
      .select("attempt_id,course_id,assignment_id,action_run_id,revision").order("attempt_id"),"Assistant receipt sources"),
    fetchNavigationRowsByChunks(selected.flatMap(t=>t.result?[t.result]:[]),ids=>client.from("performance_results")
      .select("id,attempt_id,course_id,assignment_id").eq("user_id",actor).in("id",ids).order("id"),"Assistant evaluation sources"),
  ]);
  const courseIds=targets.flatMap(target=>"course" in target && target.course?[target.course]:[]);
  for(const path of activities)if(path.course_id)courseIds.push(String(path.course_id));
  const courses=await fetchNavigationRowsByChunks(courseIds,ids=>client.from("courses")
    .select("id,revision,course_type,owner_user_id").eq("lifecycle","published").eq("class_scoped",false)
    .in("id",ids).order("id"),"Assistant source courses");
  const available=new Map(courses.map(course=>[course.id,course]));
  const tasks=targets.filter(target=>target.kind==="practice");
  const study=[...new Set(tasks.map(t=>t.course))].filter(id=>available.get(id)?.course_type==="standard");
  const editions=study.length ? await platformEditions(createServerSupabase(),actor,study) : new Map<string,PlatformEdition>();
  const live=tasks.filter(target=>{
    const course=available.get(target.course);
    return !editions.has(target.course) && course?.revision===target.expected &&
      (course.course_type==="standard" || course.course_type==="personal" && course.owner_user_id===actor);
  });
  const assignments=await fetchNavigationRowsByChunks(live.map(t=>t.id),ids=>client.from("course_assignments")
    .select("id,course_id").in("id",ids).in("course_id",[...new Set(live.map(t=>t.course))])
    .order("course_id").order("id"),"Assistant task sources");
  const requiredCourses=new Set(targets.flatMap(target=>target.kind==="micro" && target.course?[target.course]:[]));
  for(const path of activities)if(path.course_id)requiredCourses.add(String(path.course_id));
  const ownCourses=courses.filter(row=>row.course_type==="personal").map(row=>String(row.id));
  const [issued,references]=await Promise.all([
    requiredCourses.size ? issuedMicro(client,actor,[...requiredCourses].filter(id=>available.has(id))):[],
    ownCourses.length ? fetchNavigationRowsByChunks(paths,ids=>client.from("personal_course_micro_references")
      .select("course_id,id,knowledge_id,revision,resource_course").eq("owner_user_id",actor)
      .in("course_id",ownCourses).in("id",ids).order("course_id").order("id"),"Referenced activities"):[],
  ]);
  return targets.map(target=>{
    if(target.kind==="point"){
      const node=nodes.find(row=>row.id===target.id);
      return node && (!target.expected || node.current_revision_id===target.expected)?version(actor,["point",node.id,node.current_revision_id]):null;
    }
    if(target.kind==="edge"){
      const edge=edges.find(item=>item.id===target.id && item.source_node_id===target.source && item.target_node_id===target.target);
      if(!edge || target.relation && edge.relation!==target.relation || !nodes.some(node=>node.id===target.source) ||
        !nodes.some(node=>node.id===target.target))return null;
      return version(actor,["edge",edge.id,edge.source_node_id,edge.target_node_id,edge.relation]);
    }
    if(target.course && !available.has(target.course))return null;
    if(target.kind==="receipt"){
      const original=originals.find(row=>row.attempt_id===target.id && row.course_id===target.course &&
        row.assignment_id===target.task && row.action_run_id===null);
      if(!original?.revision || target.expected && original.revision!==target.expected)return null;
      if(target.result && !results.some(row=>row.id===target.result && row.attempt_id===target.id &&
        row.course_id===target.course && row.assignment_id===target.task))return null;
      return version(actor,["receipt",target.id,target.course,target.task,original.revision,target.result]);
    }
    if(target.kind==="practice"){
      const issued=editions.get(target.course);
      const rows:Record<string,unknown>[]=issued?.content.course_assignments ?? assignments;
      if((issued?.revision??available.get(target.course)?.revision)!==target.expected ||
        !rows.some(row=>row.id===target.id && row.course_id===target.course))return null;
      return version(actor,["practice",target.course,target.id,target.expected]);
    }
    if(target.kind==="action"){
      const run=actions.find(row=>row.id===target.id && row.course_id===target.course);
      if(!run || run.execution_version!==2 || !["selected","in_progress","completed"].includes(String(run.status))
        || target.task && run.assignment_id!==target.task || target.point && run.target!==target.point
        || target.path && run.micro_path_id!==target.path)return null;
      const path=target.path && activities.find(row=>row.id===target.path && row.knowledge_id===run.target &&
        (row.course_id===target.course || row.course_id==null && row.scope==="global"));
      if(target.path && !path)return null;
      if(target.attempt && !receipts.some(row=>row.id===target.attempt && row.action_run_id===target.id
        && row.course_id===run.course_id && row.assignment_id===run.assignment_id))return null;
      return version(actor,["action",run.id,run.action_id,run.binding_id,run.target,run.course_id,
        run.assignment_id,run.micro_path_id,path && path.revision,target.attempt]);
    }
    const path=activities.find(row=>row.id===target.id);
    if(!path || !Number.isSafeInteger(path.revision) || target.expected && target.expected!==path.revision || target.point && path.knowledge_id!==target.point)return null;
    const course=target.course ?? (path.course_id ? String(path.course_id) : undefined);
    if(path.course_id ? path.scope!=="course" : path.scope!=="global")return null;
    if(path.course_id && path.course_id!==course && !references.some(row=>row.course_id===course &&
      row.id===path.id && row.resource_course===path.course_id && row.revision===path.revision &&
      row.knowledge_id===path.knowledge_id))return null;
    const point=issued.find(item=>item.courseId===course && item.pointId===path.knowledge_id);
    if(course && (!available.has(course) || !permitsIssuedPath(point,target.id,Number(path.revision))))return null;
    return version(actor,["micro",path.id,path.revision,path.knowledge_id,course,point?.revision ?? available.get(course)?.revision]);
  });
}
