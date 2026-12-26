import type {SupabaseClient} from "@supabase/supabase-js";
import type {CompletionRule} from "../../src/shared/learning/assignmentCompletion.js";
import type {ClassCourseMap} from "../../src/features/course/classroom/courseMap.js";
import {positionRule,practicePositions} from "../../src/features/course/classroom/classPracticeFacts.js";
import {originalWorkflowMatches} from "./legacyClassWorkflow.js";
import {dataOrThrow} from "./query.js";

// These fields are read only through a membership-checked delivery. Never
// send the underlying map or the other releases' requirements to the student.
export const releaseFields="id,class_id,course_id,task_id,draft_revision,round_id,published_at,title:requirements->>title,courseTitle:requirements->>courseTitle,taskKey:requirements->id,courseKey:requirements->courseId,term:requirements->completionCriterion,knowledge:requirements->knowledge,prerequisites:requirements->prerequisites";
export type FrozenRelease={
  id:string;class_id:string;course_id:string;task_id:string;draft_revision:number;round_id:string;
  title:string;courseTitle:string;taskKey:unknown;courseKey?:unknown;term?:unknown;
  knowledge:unknown;prerequisites:unknown;published_at:string;
};
export type IssuedRow={id:string;issue_peers?:unknown;release_id:string;round_id:string;started_at:string|null;class_task_releases:FrozenRelease};

export function frozenPracticeEdition(course:string,revision:number,map:ClassCourseMap) {
  return {course,revision,map,positions:practicePositions(map)};
}

export function releasedRule(row:IssuedRow,edition:ReturnType<typeof frozenPracticeEdition>|undefined,publication:boolean,requirements?:unknown):CompletionRule {
  const r=row.class_task_releases;
  if(r.id!==row.release_id || r.round_id!==row.round_id)return {source:"unknown"};
  return releaseRule(r,edition,publication,requirements);
}

export function releaseRule(r:FrozenRelease,edition:ReturnType<typeof frozenPracticeEdition>|undefined,publication:boolean,requirements?:unknown):CompletionRule {
  if(!edition || edition.course!==r.course_id || edition.revision!==r.draft_revision || !r.task_id || !r.class_id || !r.course_id ||
     !r.id || !r.round_id ||
     r.taskKey!==r.task_id || (r.courseKey!=null && r.courseKey!==r.course_id))return {source:"unknown"};
  const {map,positions}=edition;
  const points=positions.get(r.task_id);
  if(!points?.size)return {source:"unknown"};
  const explicit=positionRule(points,r.term);
  if(explicit.source!=="unknown")return explicit;
  const placements=[...points.values()];

  // The old class protocol froze the original delivery and the two-field
  // placement together, before course-level publication grants existed.
  const base=!publication && !map.teaching && !map.courseMicro &&
    typeof r.courseTitle==="string" && !!r.courseTitle && r.courseTitle===map.title &&
    typeof r.title==="string" && !!r.title && Array.isArray(r.knowledge) && Array.isArray(r.prerequisites);
  const original=base && (placements.every(items=>items.every(item=>item.title===r.title && Object.keys(item).length===2)) ||
    (r.courseKey===r.course_id && requirements!==undefined && originalWorkflowMatches(map,r,requirements)));
  return original ? {source:"legacy-class",criterion:"submitted"} : {source:"unknown"};
}

/** Group by the already authorised class and course and read exact versions.
 * A missing edition or a mismatched release stays undecided. */
export async function readClassRules(db:SupabaseClient,rows:IssuedRow[]) {
  const groups=new Map<string,IssuedRow[]>();
  for(const row of rows){
    const {class_id,course_id}=row.class_task_releases;
    const key=JSON.stringify([class_id,course_id]);
    const group=groups.get(key)??[];
    group.push(row);groups.set(key,group);
  }
  const rules=new Map<string,CompletionRule>();
  for(const group of groups.values()){
    const {class_id,course_id}=group[0].class_task_releases;
    const revisions=[...new Set(group.map(row=>row.class_task_releases.draft_revision))];
    for(let i=0;i<revisions.length;i+=80){
      const batch=revisions.slice(i,i+80);
      const [maps,published]=await Promise.all([
        db.from("class_course_editions").select("revision,course_map").eq("course_id",course_id).in("revision",batch),
        group.some(row=>row.class_task_releases.term==null)
          ? db.from("class_course_publications").select("revision").eq("class_id",class_id).eq("course_id",course_id).in("revision",batch)
          : {data:[],error:null},
      ]);
      const editions=new Map((dataOrThrow(maps.data,maps.error,"Read issued practice terms")??[])
        .map(item=>[Number(item.revision),item.course_map ? frozenPracticeEdition(course_id,Number(item.revision),item.course_map as ClassCourseMap) : undefined]));
      const current=new Set((dataOrThrow(published.data,published.error,"Read class publication scope")??[])
        .map(item=>Number(item.revision)));
      const candidates:IssuedRow[]=[];
      for(const row of group){
        const r=row.class_task_releases;
        if(!batch.includes(r.draft_revision))continue;
        const edition=editions.get(r.draft_revision),publication=current.has(r.draft_revision);
        const rule=releasedRule(row,edition,publication);
        rules.set(row.id,rule);
        const points=edition?.positions.get(r.task_id);
        if(rule.source==="unknown" && !publication && r.term==null && r.courseKey===course_id &&
          !edition?.map.teaching && !edition?.map.courseMicro && points?.size &&
          [...points.values()].every(items=>items.every(item=>typeof item.required==="boolean" &&
            Object.keys(item).length===3 && item.title===r.title)))candidates.push(row);
      }
      // The small delivery projection cannot distinguish an omitted key
      // from a present JSON null. Inspect only the candidate originals.
      for(let j=0;j<candidates.length;j+=40){
        const page=candidates.slice(j,j+40);
        const result=await db.from("class_task_releases").select("id,task_id,round_id,draft_revision,requirements")
          .eq("class_id",class_id).eq("course_id",course_id).in("id",page.map(row=>row.release_id));
        const originals=dataOrThrow(result.data,result.error,"Read original practice contract");
        for(const row of page){
          const r=row.class_task_releases;
          const original=originals?.find(item=>item.id===r.id && item.task_id===r.task_id &&
            item.round_id===r.round_id && item.draft_revision===r.draft_revision);
          if(original)rules.set(row.id,releasedRule(row,editions.get(r.draft_revision),false,original.requirements));
        }
      }
    }
  }
  return rules;
}
