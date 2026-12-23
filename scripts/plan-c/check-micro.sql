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
-- Re-evaluate orphaned positions rather than granting access or rewriting IDs.
select decision,count(*) as paths from (
  select case
    -- Class paths are positioned by an edition, not by platform curriculum.
    -- Count the path once even when several editions reuse it. This verifies
    -- placement only, not content equivalence or a student's access.
    when p.class_edition then case when exists (
      select from private.class_micro_steps f
      join public.class_course_point_positions cp
        on (cp.course_id,cp.revision)=(f.course_id,f.revision)
      join public.knowledge_node_revisions nr
        on nr.id=cp.node_revision_id and nr.node_id=f.node_id
      join public.courses c on c.id=f.course_id and (c.class_scoped or exists(
        select from private.class_point_copy_sources src where src.node_id=f.node_id))
      where (f.course_id,f.source_course_id,f.node_id,f.path_id,f.path_revision)=
            (p.course_id,p.course_id,p.knowledge_id,p.id,p.revision)
    ) then 'class-position' else 'review-class-location' end
    when not exists(select from public.curriculum_coverages c
      where c.course_id=p.course_id and c.node_id=p.knowledge_id) then 'review-location'
    when not p.required then 'optional'
    when b.path_id is null then 'course-only'
    when s.signature=b.signature and s.revision=b.revision and s.current_revision_id=b.current_revision_id
      then 'verified-course-baseline'
    else 'review-version' end decision
  from public.micro_learning_paths p
  left join private.legacy_course_micro b on b.course_id=p.course_id and b.knowledge_id=p.knowledge_id and b.path_id=p.id
  left join private.course_micro_signatures s on s.path_id=p.id
  where p.status='published' and p.scope='course' and p.mode='learn'
) items group by decision order by decision;
rollback;
