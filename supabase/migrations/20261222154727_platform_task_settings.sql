-- Public assignment rows hold learner-visible settings only. The service
-- validates the locked draft revision and projects out private grading data.
alter table public.course_assignments
  add column completion_criterion text check(completion_criterion in ('submitted','accepted')),
  add column output_contract jsonb check(jsonb_typeof(output_contract)='object'),
  add column point_placement jsonb check(jsonb_typeof(point_placement)='object'),
  add column practice_settings jsonb check(jsonb_typeof(practice_settings)='object'
    and not practice_settings ? 'rubric'
    and not jsonb_path_exists(practice_settings,'$.cases[*].expected'));

create function public.publish_platform_tasks(p_course_id text,p_expected_revision integer,p_actor uuid,p_tasks jsonb)
returns table(revision text) language plpgsql security invoker set search_path='' as $$
declare
  saved jsonb;
  updated integer;
begin
  select d.payload->'previewRuntime' into strict saved
  from public.course_authoring_drafts d join public.courses c on c.id=d.course_id
  where d.course_id=p_course_id and d.revision=p_expected_revision
    and d.author_user_id=p_actor and not c.class_scoped
    and (case when c.course_type='personal' then c.owner_user_id=p_actor
              else c.author_user_id is null or c.author_user_id=p_actor end)
    and exists(select from public.profiles where id=p_actor and role in ('teacher','admin'))
  for update of d,c;
  if jsonb_typeof(p_tasks) is distinct from 'array' or
    jsonb_array_length(p_tasks)<>jsonb_array_length(coalesce(saved->'assignments','[]')) or
    exists(select from jsonb_array_elements(p_tasks) task
      where not exists(select from jsonb_array_elements(saved->'assignments') original
        where original->>'id'=task->>'id'
          and original->'completionCriterion' is not distinct from task->'completionCriterion'
          and original->'outputContract' is not distinct from task->'outputContract'
          and original->'pointPlacement' is not distinct from task->'pointPlacement'))
    then raise exception 'Task projection does not match draft'; end if;
  return query select p.revision from public.publish_course_authoring_draft(p_course_id,p_expected_revision) p;
  update public.course_assignments a set completion_criterion=t->>'completionCriterion',
    output_contract=t->'outputContract',point_placement=t->'pointPlacement',practice_settings=t->'practice'
  from jsonb_array_elements(p_tasks) t where a.course_id=p_course_id and a.id=t->>'id';
  get diagnostics updated=row_count;
  if updated<>jsonb_array_length(p_tasks) then raise exception 'Incomplete task publication'; end if;
end $$;
revoke all on function public.publish_platform_tasks(text,integer,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.publish_platform_tasks(text,integer,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
