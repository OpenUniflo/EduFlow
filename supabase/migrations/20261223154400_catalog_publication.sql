-- Catalog imports and existing drafts use the same storage and projection
-- as the editor. Compare the exact snapshot inspected by the service.
create function private.platform_content(p_course text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  current_course public.courses;
  payload jsonb;
begin
  select * into strict current_course from public.courses where id=p_course;
  select jsonb_build_object(
    'courses',to_jsonb(current_course),
    'course_curricula',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.course_curricula r where course_id=p_course),'[]'),
    'curriculum_chapters',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.curriculum_chapters r where course_id=p_course),'[]'),
    'curriculum_lessons',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.curriculum_lessons r where course_id=p_course),'[]'),
    'curriculum_coverages',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.curriculum_coverages r where course_id=p_course),'[]'),
    'curriculum_sequences',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.curriculum_sequences r where course_id=p_course),'[]'),
    'course_assignments',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.course_assignments r where course_id=p_course),'[]'),
    'assignment_coverages',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.assignment_coverages r where course_id=p_course),'[]'),
    'assignment_dependencies',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.assignment_dependencies r where course_id=p_course),'[]'),
    'chapter_outcomes',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.chapter_outcomes r where course_id=p_course),'[]'),
    'assignment_outcome_compositions',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.assignment_outcome_compositions r where course_id=p_course),'[]'),
    'final_projects',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.final_projects r where course_id=p_course),'[]'),
    'final_project_outcome_compositions',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.final_project_outcome_compositions r where course_id=p_course),'[]'),
    'materials',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.materials r where course_id=p_course),'[]'),
    'material_segments',coalesce((select jsonb_agg(to_jsonb(r) order by r.display_order,r.id) from public.material_segments r where course_id=p_course),'[]'),
    'material_knowledge_coverages',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.material_knowledge_coverages r where course_id=p_course),'[]'),
    'course_target_knowledge',coalesce((select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.course_target_knowledge r where course_id=p_course),'[]'),
    'paths',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('units',(
      select jsonb_agg(to_jsonb(u)||jsonb_build_object('steps',(
        select jsonb_agg(to_jsonb(s) order by s.position) from public.micro_steps s where s.unit_id=u.id
      )) order by u.position) from public.micro_units u where u.path_id=p.id
    )) order by p.id) from public.micro_learning_paths p where p.status='published' and p.class_edition is null
       and (p.course_id=p_course or (p.scope='global' and p.course_id is null and exists(
         select from public.curriculum_coverages c where c.course_id=p_course and c.node_id=p.knowledge_id)))),'[]')
  ) into payload;
  return payload;
end $$;

create or replace function private.freeze_platform_edition(p_course text,p_map jsonb,p_tasks jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  current_course public.courses;
  payload jsonb;
begin
  select * into strict current_course from public.courses where id=p_course and not class_scoped
    and course_type='standard' and lifecycle='published' for update;
  if exists(select from private.platform_editions where course_id=p_course and revision=current_course.revision)
    then return; end if;
  payload:=private.platform_content(p_course);
  insert into private.platform_editions(course_id,revision,course_map,content,review_tasks)
    values(p_course,current_course.revision,p_map,payload,p_tasks);
end $$;

create function public.persisted_release_source(p_course text,p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  source jsonb;
  current_map jsonb;
begin
  if not exists(select from public.courses c join public.profiles u on u.id=p_actor
      where c.id=p_course and not c.class_scoped and c.course_type='standard' and c.lifecycle='draft'
      and (c.author_user_id is null or c.author_user_id=p_actor) and u.role in ('teacher','admin'))
    then raise insufficient_privilege; end if;
  if exists(select from public.course_authoring_drafts where course_id=p_course)
    then raise serialization_failure; end if;
  select e.course_map into current_map from private.platform_editions e join public.courses c
    on e.course_id=c.id and e.revision=c.revision where c.id=p_course;
  source:=private.platform_content(p_course);
  return jsonb_build_object('content',source,'map',current_map,'stamp',md5(source::text));
end $$;

create function public.publish_persisted_edition(p_course text,p_actor uuid,p_stamp text,p_map jsonb,p_tasks jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare
  source jsonb;
  next_revision text;
  point jsonb;
begin
  perform from public.courses where id=p_course for update;
  source:=public.persisted_release_source(p_course,p_actor);
  if source->>'stamp' is distinct from p_stamp or jsonb_typeof(p_map->'chapters') is distinct from 'array'
    then raise serialization_failure; end if;
  for point in select nd from jsonb_array_elements(p_map->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd order by nd->>'id' loop
    perform from public.knowledge_nodes where id=point->>'id' for share;
    perform from private.point_reuse_rights where revision_id=point->>'revisionId' for share;
    if point->>'revisionId' is null or not exists(select from public.reusable_point_revisions(p_actor,
        jsonb_build_array(jsonb_build_object('node_id',point->>'id','revision_id',point->>'revisionId')),'public'))
      then raise serialization_failure; end if;
  end loop;
  next_revision:='published-'||gen_random_uuid()::text;
  update public.courses set lifecycle='published',generation_status='ready',revision=next_revision,updated_at=now()
    where id=p_course;
  perform private.freeze_platform_edition(p_course,p_map,p_tasks);
  -- Only the publication metadata is allowed to change while freezing.
  if exists(select from private.platform_editions where course_id=p_course and revision=next_revision
      and content-'courses' is distinct from (source->'content')-'courses')
    then raise serialization_failure; end if;
  return next_revision;
end $$;
revoke all on function private.platform_content(text),public.persisted_release_source(text,uuid),
 public.publish_persisted_edition(text,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.persisted_release_source(text,uuid),
 public.publish_persisted_edition(text,uuid,text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
