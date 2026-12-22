-- Read-only structural export for a local rehearsal. No course text, identifiers,
-- user data, URLs, timestamps, grants or fingerprints leave the database.
with issued as (
  select class_id,course_id,draft_revision as revision,count(distinct task_id) as tasks
  from public.class_task_releases group by class_id,course_id,draft_revision
), positions as (
  select class_id,course_id,revision,tasks,chapter->>'id' as chapter_id,node->>'id' as node_id,
    format('["class",%s,%s,%s,"coverage",%s]',to_json(class_id),to_json(course_id),revision,
      to_json(format('classroom:%s:%s:%s:coverage:%s:%s',class_id,course_id,revision,
        chapter->>'id',node->>'id'))) as position_key
  from issued join public.class_course_editions using(course_id,revision)
  cross join lateral jsonb_array_elements(course_map->'chapters') chapter
  cross join lateral jsonb_array_elements(chapter->'nodes') node
  where not course_map ? 'teaching' and not node ? 'revisionId'
    and not exists (select from public.class_course_publications p
      where p.class_id=issued.class_id and p.course_id=issued.course_id and p.revision=issued.revision)
)
select dense_rank() over(order by class_id) as cohort,
  dense_rank() over(order by course_id) as course,
  dense_rank() over(partition by course_id order by revision) as edition,
  dense_rank() over(partition by course_id order by chapter_id) as chapter,
  dense_rank() over(order by node_id) as point,tasks,
  exists(select from private.learning_point_migration_ledger l
    where l.source_environment='preview' and l.position_key=p.position_key and l.source_node_id=p.node_id
      and l.decision='review' and l.reason='unverified-source' and l.target_revision_id is null) as reviewed
from positions p order by 1,2,3,4,5;
