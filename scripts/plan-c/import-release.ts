import {platformTasks} from "../../api/_lib/platformTasks";
import {projectPlatformCourse,releaseTables,type PlatformEdition} from "../../api/_lib/platformEdition";
import {materialReferenceIssues} from "../../src/features/course/classroom/releaseMaterials";
import type {CourseRuntimeData} from "../../src/features/course/runtime/courseRuntime";
import type {CourseMapRelation} from "../../src/features/course/classroom/courseMap";

type ImportCourse={
  content:PlatformEdition["content"];relations:CourseMapRelation[];
  denied:boolean;required:string[];
};

export function validateImportedCourse({content,relations,denied,required}:ImportCourse){
  if(denied)throw new Error("导入包含未获许可的修订或其他作者的课程。");
  const course=projectPlatformCourse(content.courses,releaseTables.map(t=>content[t]),null,true) as CourseRuntimeData|null;
  if(!course || !course.curriculumCoverages.length || materialReferenceIssues(course).length)
    throw new Error("导入缺少课程位置或材料分段。");
  platformTasks({...course,relations},undefined,new Set(required));
}

// An import may add identities and reference an already published revision. It
// cannot publish a replacement for an existing source by incrementing a number.
// Compare the same documents and assessment proofs used to pin course references.
// The document includes optional units, ordering and duration, while the step
// proof also covers external criteria and H5P grading.
const originals=`select kind,id,sha256(convert_to(body::text,'UTF8')) as proof from (
  select 'point' as kind,n.id,jsonb_build_array(n.scope,n.owner_id,n.current_revision_id,
    n.status,n.title,n.description,n.node_type,n.mastery_criteria) as body
    from public.knowledge_nodes n
  union all select 'revision',r.id,to_jsonb(r) from public.knowledge_node_revisions r
  union all select 'path',p.id,p.document from private.global_micro_documents p
  union all select 'step',v.step_id,to_jsonb(v) from private.micro_step_versions v where v.course_id is null
) as sources`;

// The official exporter writes upserts, including snapshots without courses.
// Hold the source tables only for this local transaction. Compare the final
// state after deferred checks, both in the dry run and in the actual import.
function protectOriginals(sql:string){
  return sql.replace(/\nbegin;\s/i,()=>`
begin;
lock table public.knowledge_nodes,public.knowledge_node_revisions,public.micro_learning_paths,
  public.micro_units,public.micro_steps,public.micro_step_criteria,public.h5p_contents in share row exclusive mode;
create temporary table import_originals on commit drop as ${originals};
`).replace(/\ncommit;\s*$/i,()=>`
set constraints all immediate;
do $$begin
  if exists(select * from import_originals except (${originals})) then
    raise exception '导入不能覆盖已有学习点、原版练习或通过条件。请保留原件，使用独立副本。';
  end if;
end $$;
commit;
`);
}

// Local snapshots are trusted, transaction-delimited SQL produced by the
// exporter. Roll back the full projection before any persistent import.
// Compare the same input stamp on replay and stage imports for teacher review.
export function importRelease(sql:string,execute:(sql:string)=>string){
  const courses=/\binsert into public\.courses\s*\(/i.test(sql);
  const sources=/\bpublic\.(knowledge_nodes|knowledge_node_revisions|micro_learning_paths|micro_units|micro_steps|micro_step_criteria|h5p_contents)\b/i.test(sql);
  if(!courses && !sources)return execute(sql);
  if(!/\nbegin;\s/i.test(sql) || !/\ncommit;\s*$/i.test(sql))throw Error("Expected a transactional course snapshot");
  const checked=sources ? protectOriginals(sql) : sql;
  if(!courses)return execute(checked);
  const staged=checked.replace(/\nbegin;\s/i,()=>`
begin;
create temporary table incoming(id text primary key) on commit drop;
create function pg_temp.stage_course() returns trigger language plpgsql as $$
begin
  if new.class_scoped or new.course_type<>'standard' or new.author_user_id is not null or
     exists(select from private.platform_editions where course_id=new.id)
    then raise exception 'Cannot replace an owned or versioned course by import'; end if;
  insert into incoming values(new.id) on conflict do nothing;
  new.lifecycle:='draft';
  return new;
end $$;
create trigger stage_import before insert or update on public.courses for each row execute function pg_temp.stage_course();
`).replace(/\ncommit;\s*$/i,`
set constraints all immediate;
drop trigger stage_import on public.courses;
create temporary table candidate on commit drop as
  select i.id,private.platform_content(i.id) content,
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'source',e.source_node_id,'target',e.target_node_id,
      'strength',e.prerequisite_strength) order by e.id)
      from public.knowledge_edges e where e.relation='prerequisite' and e.lifecycle_status='active' and
        exists(select from public.curriculum_coverages c where c.course_id=i.id and c.node_id=e.source_node_id) and
        exists(select from public.curriculum_coverages c where c.course_id=i.id and c.node_id=e.target_node_id)),'[]') relations,
    exists(select from public.curriculum_coverages c join public.knowledge_nodes n on n.id=c.node_id
      left join private.point_reuse_rights g on g.revision_id=n.current_revision_id
      where c.course_id=i.id and (n.scope<>'global' or n.status<>'active' or g.allow_public is not true
        or g.revoked_at is not null or g.expires_at<=statement_timestamp())) denied,
    array(select distinct knowledge_id from public.micro_learning_paths p where (p.course_id=i.id or p.scope='global')
      and not p.class_edition and p.mode='learn' and p.status='published' and p.required
      and exists(select from public.micro_units u join public.micro_steps s on s.unit_id=u.id where u.path_id=p.id and u.required)
      order by knowledge_id) required
  from incoming i;
`);
  // Imported rows with default timestamps differ across transactions.
  // Compare the complete teaching input, excluding storage audit clocks.
  const stamp=`md5(coalesce(jsonb_agg(
    jsonb_set(to_jsonb(c),'{content,courses}',(c.content->'courses')-'created_at'-'updated_at')
      order by c.id),'[]')::text)`;
  const inspect=execute(staged+`select jsonb_build_object('courses',coalesce(jsonb_agg(to_jsonb(c)),'[]'),'stamp',${stamp}) from candidate c;rollback;`);
  const review=JSON.parse(inspect) as {courses:ImportCourse[];stamp:string};
  if(!/^[a-f0-9]{32}$/.test(review.stamp))throw Error("Missing import review");
  for(const course of review.courses)validateImportedCourse(course);
  execute(staged+`do $$begin if (select ${stamp} from candidate c)<>'${review.stamp}' then raise serialization_failure; end if; end $$;
select private.approve_catalog_import(id) from incoming;
commit;`);
}
