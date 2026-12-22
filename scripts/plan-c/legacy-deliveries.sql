-- Preview read-only. Export ranks and flags only. Do not include names,
-- identifiers, timestamps, assignment text or submitted work.
with old as (
  select r.class_id,r.course_id,r.draft_revision,r.id,r.task_id,r.round_id,
    r.published_at,d.student_id,d.started_at is not null started,v.id is not null visible,
    d.id is not null issued,
    exists(select from public.teaching_class_members m where m.class_id=r.class_id and m.student_id=d.student_id) member,
    c.lifecycle='archived' archived,
    e.course_id is not null and (d.id is null or d.round_id=r.round_id) consistent,
    exists(select from public.class_task_submissions s where s.delivery_id=d.id) submitted
  from public.class_task_releases r
  join public.courses c on c.id=r.course_id
  left join public.class_course_editions e on (e.course_id,e.revision)=(r.course_id,r.draft_revision)
  left join public.class_task_deliveries d on d.release_id=r.id
  left join public.visible_class_deliveries v on v.id=d.id
  where not exists(select from public.class_course_publications p
    where (p.class_id,p.course_id,p.revision)=(r.class_id,r.course_id,r.draft_revision))
)
select dense_rank() over(order by class_id) cohort,
  dense_rank() over(order by course_id) course,
  dense_rank() over(partition by course_id order by draft_revision) edition,
  dense_rank() over(order by course_id,task_id) task,
  dense_rank() over(order by round_id) round_no,
  dense_rank() over(order by published_at,id) publication,
  case when issued then dense_rank() over(order by student_id) else 0 end learner,
  started,visible,member,archived,consistent,submitted
from old order by publication,learner;
