-- Counts only. Never guess a path revision for persisted progress or replay a write.
\set ON_ERROR_STOP on
begin transaction isolation level repeatable read read only;
set local statement_timeout='60s';
select decision,count(*) as attempts from private.micro_progress_review group by decision order by decision;
with completed as (
  select u.user_id,u.path_id,u.unit_id,step.id step_id
  from public.user_micro_unit_progress u
  cross join lateral jsonb_array_elements_text(u.completed_step_ids) step(id)
), classified as (
  select case
    when not exists(select from public.micro_units u join public.micro_steps s on s.unit_id=u.id
                    where (u.path_id,u.id,s.id)=(c.path_id,c.unit_id,c.step_id)) then 'orphan'
    when exists(select from private.micro_progress_review a
                where (a.user_id,a.path_id,a.unit_id,a.step_id)=(c.user_id,c.path_id,c.unit_id,c.step_id)
                  and a.decision='exact') then 'exact'
    when exists(select from private.micro_progress_review a
                where (a.user_id,a.path_id,a.unit_id,a.step_id)=(c.user_id,c.path_id,c.unit_id,c.step_id)
                  and a.decision='compatible') then 'compatible'
    else 'history-only'
  end status from completed c
)
select status,count(*) as steps from classified group by status order by status;
select count(*) filter(where course_id is null) as independent_paths,
       count(*) filter(where status='published' and mode='learn' and required) as required_learn,
       count(*) filter(where not exists(select from public.knowledge_nodes n where n.id=p.knowledge_id)) as orphaned
from public.micro_learning_paths p;
rollback;
