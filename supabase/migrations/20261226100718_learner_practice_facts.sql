-- Return only the authenticated learner's task facts. Keep edition bodies,
-- assessment answers, evaluator settings, and private terms inside the DB.
-- Completion and dependency policy are shared with the classroom adapter.
create function public.learner_practice_facts(p_actor uuid,p_courses text[])
returns table(course_id text,assignment_id text,revision text,task_term text,attempt_term text,
  original_platform boolean,matched boolean,attempt_present boolean,result_outcome text,
  submitted_at timestamptz,reviewed_at timestamptz,state_status text,state_updated_at timestamptz)
language sql stable security definer set search_path='' as $$
with selected as (
  select c.id,coalesce(en.revision,c.revision) as revision,e.content,e.evaluation_basis,e.course_map,e.review_tasks,
    e.course_map is null and e.review_tasks='[]'::jsonb and e.course_id is not null as prior,
    e.course_id is not null as frozen
  from public.courses c
  left join private.platform_enrollments en on en.course_id=c.id and en.student_id=p_actor
  left join private.platform_editions e on e.course_id=c.id and e.revision=coalesce(en.revision,c.revision)
  where p_actor is not null and c.id=any(p_courses) and c.lifecycle='published'
    and c.course_type='standard' and not c.class_scoped
    and (en.course_id is null or e.course_id is not null)
    and (e.course_id is null or (e.content#>>'{courses,id}'=c.id and e.content#>>'{courses,revision}'=e.revision))
), tasks as (
  select c.*,s.assignment_id,s.status,s.submitted_at as recorded,s.updated_at,
    case when c.frozen then t.body else to_jsonb(live) end as task,
    case when c.frozen then c.evaluation_basis->s.assignment_id
      when jsonb_typeof(live.acceptance_criteria)='array'
        then private.current_practice_terms(c.id,s.assignment_id) end as basis
  from selected c join public.user_assignment_states s on s.user_id=p_actor and s.course_id=c.id
  left join public.course_assignments live on not c.frozen and live.course_id=c.id and live.id=s.assignment_id
  left join lateral (
    select (jsonb_agg(item)->0) as body from jsonb_array_elements(
      case when jsonb_typeof(c.content->'course_assignments')='array' then c.content->'course_assignments' else '[]' end) item
    where item->>'course_id'=c.id and item->>'id'=s.assignment_id having count(*)=1
  ) t on c.frozen
  where s.status in ('submitted','accepted','needs_revision','completed')
), edition_rules as (
  select c.id,item->>'id' as task_id,item->'completionCriterion' as rule
  from selected c cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.review_tasks)='array' then c.review_tasks else '[]' end) item
  where item ? 'completionCriterion'
  union all
  select c.id,item->>'id',item->'completionCriterion'
  from selected c cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.course_map->'chapters')='array' then c.course_map->'chapters' else '[]' end) chapter
  cross join lateral jsonb_array_elements(case when jsonb_typeof(chapter->'nodes')='array' then chapter->'nodes' else '[]' end) point
  cross join lateral jsonb_array_elements(case when jsonb_typeof(point->'tasks')='array' then point->'tasks' else '[]' end) item
  where item ? 'completionCriterion'
), evidence as (
  select s.*,a.id as attempt_id,a.submitted_at,t.terms,t.course_revision,r.outcome,r.evaluated_at,
    coalesce(s.prior and jsonb_typeof(s.task->'title')='string' and trim(s.task->>'title')<>''
      and s.task->'title'=s.basis->'title' and s.task->'completion_criterion'='null'::jsonb and s.basis->'completion'='null'::jsonb
      and s.task->'point_placement'='null'::jsonb and s.basis->'placement'='null'::jsonb
      and jsonb_typeof(s.basis->'coverage')='array' and s.basis->'coverage'<>'[]'::jsonb
      and s.basis->'coverage'=(
        select jsonb_agg(jsonb_build_array(link->'node_id',link->'role',link->'required')
          order by link->>'node_id',link->>'role',link->'required')
        from jsonb_array_elements(case when jsonb_typeof(s.content->'assignment_coverages')='array'
          then s.content->'assignment_coverages' else '[]' end) link
        where link->>'course_id'=s.id and link->>'assignment_id'=s.assignment_id and exists (
          select from jsonb_array_elements(case when jsonb_typeof(s.content->'curriculum_coverages')='array'
            then s.content->'curriculum_coverages' else '[]' end) pos
          where pos->>'course_id'=s.id and pos->>'node_id'=link->>'node_id')
      ),false) as original
  from tasks s
  left join lateral (
    select a.id,a.submitted_at from public.learning_attempts a
      where a.user_id=p_actor and a.course_id=s.id and a.assignment_id=s.assignment_id
        and a.action_run_id is null and a.withdrawn_at is null
      order by a.attempt_number desc,a.id desc limit 1
  ) a on true
  left join private.platform_attempt_terms t on t.attempt_id=a.id
  left join lateral (
    select r.outcome,r.evaluated_at from public.performance_results r
      where r.attempt_id=a.id and r.user_id=p_actor and r.course_id=s.id and r.assignment_id=s.assignment_id
      order by r.version desc limit 1
  ) r on true
)
select s.id,s.assignment_id,s.revision,
  case when s.task->>'completion_criterion' in ('submitted','accepted') then s.task->>'completion_criterion'
    when s.task->>'completion_criterion' is not null then 'invalid' end,
  case when s.terms->>'completion' in ('submitted','accepted') then s.terms->>'completion'
    when s.terms->>'completion' is not null then 'invalid' end,
  s.original,
  coalesce(s.task is not null and s.terms is not null and s.basis is not null
    and (s.course_revision=s.revision or (s.course_revision is null and s.original and s.terms=s.basis))
    and s.basis-'completion'=s.terms-'completion'
    and s.basis->>'completion' is not distinct from s.task->>'completion_criterion'
    and not exists (select from edition_rules p where p.id=s.id and p.task_id=s.assignment_id
      and p.rule is distinct from s.task->'completion_criterion')
    and (s.recorded is null or s.recorded=s.submitted_at),false),
  s.attempt_id is not null,s.outcome,s.submitted_at,s.evaluated_at,s.status,s.updated_at
from evidence s
$$;
revoke all on function public.learner_practice_facts(uuid,text[]) from public,anon,authenticated;
grant execute on function public.learner_practice_facts(uuid,text[]) to service_role;
notify pgrst,'reload schema';
