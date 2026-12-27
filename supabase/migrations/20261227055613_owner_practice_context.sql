-- Personal work already freezes the title and rubric on its private
-- review receipt, independent of an invitation. Preserve the missing
-- learner-facing prompt and original placement there, once per submission.
-- No answers, workflow settings or new fields on the reviewer view.
alter table public.private_workflow_reviews add column original_task jsonb;

do $$
declare
  body text:=pg_get_functiondef('public.freeze_private_workflow_rubric()'::regprocedure);
  columns constant text:='public.private_workflow_reviews(attempt_id,assignment_title,criteria,standards)';
  source constant text:=' from public.course_assignments a join public.courses c';
begin
  if strpos(body,columns)=0 or strpos(body,source)=0 then raise exception 'Unexpected private submission projection'; end if;
  body:=replace(body,columns,'public.private_workflow_reviews(attempt_id,assignment_title,criteria,standards,original_task)');
  execute replace(body,source,$new$   ,jsonb_build_object('revision',c.revision,'description',a.description,
      'requirements',a.requirements,'expectedOutput',a.expected_output,'placement',a.point_placement,
      'coverage',coalesce((select jsonb_agg(jsonb_build_array(ac.node_id,ac.role,ac.required)
        order by ac.node_id,ac.role,ac.required) from public.assignment_coverages ac
        where ac.course_id=a.course_id and ac.assignment_id=a.id),'[]'::jsonb))
$new$||source);
end $$;

-- A private assignment's coverage can change independently of its ID.
-- Keep the pre-existing legacy branch for old evidence only. A known
-- empty original set must never fall through to current coverage.
create or replace function private.review_coverage(attempt uuid)
returns table(course_id text,assignment_id text,node_id text)
language sql stable security definer set search_path='' as $$
  select a.course_id,a.assignment_id,entry->>0
    from public.learning_attempts a join private.platform_attempt_terms t on a.id=t.attempt_id
    cross join lateral jsonb_array_elements(t.terms->'coverage') entry where a.id=attempt
  union all
  select a.course_id,a.assignment_id,entry->>0
    from public.learning_attempts a join public.courses c on c.id=a.course_id and c.course_type='personal'
    left join public.private_workflow_reviews p on p.attempt_id=a.id
    cross join lateral jsonb_array_elements(case when p.original_task is null then (
      select jsonb_agg(jsonb_build_array(ac.node_id)) from public.assignment_coverages ac
      where ac.course_id=a.course_id and ac.assignment_id=a.assignment_id)
      else p.original_task->'coverage' end) entry
    where a.id=attempt
$$;

-- Reuse the history reader. The owner can still identify a pre-snapshot
-- private receipt by its own frozen title without borrowing a later edition.
do $$
declare
  body text:=pg_get_functiondef('public.owner_attempt_locations(uuid,uuid[])'::regprocedure);
  anchor constant text:='where a.user_id=p_actor and a.id=any(p_attempts)';
begin
  if strpos(body,anchor)=0 then raise exception 'Unexpected receipt attribution'; end if;
  execute replace(body,anchor,anchor||$new$
  union all
  select a.id,p.assignment_title,null::text,p.original_task->>'revision',
    p.original_task->'placement',p.original_task->'coverage',null::jsonb,null::jsonb,null::jsonb
  from public.learning_attempts a join public.private_workflow_reviews p on p.attempt_id=a.id
    join public.courses c on c.id=a.course_id and c.course_type='personal' and c.owner_user_id=p_actor
      and c.lifecycle='published' and not c.class_scoped
  where a.user_id=p_actor and a.id=any(p_attempts)$new$);
end $$;

-- Only the server may request these receipt-bound prompts. Never return a
-- workflow, hidden cases, grading answers, settings or raw edition documents.
create function public.owner_practice_context(p_actor uuid,p_attempts uuid[])
returns table(attempt_id uuid,course_id text,assignment_id text,action_run_id uuid,
  revision text,brief jsonb,coverage jsonb,experience_type text)
language sql stable security definer set search_path='' as $$
with owned as (
  select a.id,a.course_id,a.assignment_id,a.action_run_id,
    case when c.course_type='personal' then p.original_task->>'revision' else t.course_revision end as course_revision,
    case when c.course_type='personal' then coalesce(p.original_task,'{}'::jsonb)||
      jsonb_build_object('title',p.assignment_title,'criteria',p.criteria) else t.terms end as terms
  from public.learning_attempts a
  join public.courses c on c.id=a.course_id and c.lifecycle='published' and not c.class_scoped
    and (c.course_type='standard' or (c.course_type='personal' and c.owner_user_id=p_actor))
  left join private.platform_attempt_terms t on t.attempt_id=a.id and c.course_type='standard'
  left join public.private_workflow_reviews p on p.attempt_id=a.id and c.course_type='personal'
  where a.user_id=p_actor and a.withdrawn_at is null and a.id=any(p_attempts)
    and cardinality(p_attempts) between 1 and 100
)
select o.id,o.course_id,o.assignment_id,o.action_run_id,o.course_revision,
  case when private.review_label(o.terms->'title') is not null then
    jsonb_build_object('title',o.terms->'title')||
    case when private.valid_work_criteria(o.terms->'criteria')
      then jsonb_build_object('criteria',(select jsonb_agg(v->'rubric' order by n)
        from jsonb_array_elements(o.terms->'criteria') with ordinality x(v,n)))
      else '{}'::jsonb end||
    case when jsonb_typeof(o.terms->'description')='string'
        and jsonb_typeof(o.terms->'expectedOutput')='string'
        and jsonb_typeof(o.terms->'requirements')='array'
        and not jsonb_path_exists(o.terms->'requirements','$[*] ? (@.type() != "string")')
      then jsonb_build_object('description',o.terms->'description',
        'requirements',o.terms->'requirements','expectedOutput',o.terms->'expectedOutput')
      else '{}'::jsonb end
    end,
  case when jsonb_typeof(o.terms->'coverage')='array' then o.terms->'coverage' end,
  -- A digest is not a validator or an answer key. Only disclose the type
  -- when the exact original edition still contains the matching settings.
  case when e.evaluation_basis->o.assignment_id=o.terms and e.content#>>'{courses,id}'=o.course_id
    and e.content#>>'{courses,revision}'=o.course_revision then (
      select case when count(*)=1 and bool_and(
        o.terms->>'settingsDigest'=encode(sha256(convert_to(jsonb_build_array(
          item->'practice_settings',item->'experience',item->'output_contract',item->'workflow_input')::text,'UTF8')),'hex')
        and item#>>'{experience,type}' in ('answer','code','workflow','trace'))
        then min(item#>>'{experience,type}') end
      from jsonb_array_elements(case when jsonb_typeof(e.content->'course_assignments')='array'
          then e.content->'course_assignments' else '[]' end) item
      where item->>'course_id'=o.course_id and item->>'id'=o.assignment_id) end
from owned o left join private.platform_editions e
  on e.course_id=o.course_id and e.revision=o.course_revision
$$;
revoke all on function public.owner_practice_context(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.owner_practice_context(uuid,uuid[]) to service_role;
notify pgrst,'reload schema';
