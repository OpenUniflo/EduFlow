-- Run in a transaction before stage-mappings.sql and replay-ledger.sql.
-- Caller sets plan_c.source to local or preview and audits the batch before commit.
-- Only the original chapter/node format without a pinned source is eligible.
-- Match planPointMigration's JSON.stringify key by encoding each value separately.
create temporary table audited_positions on commit drop as
with issued as (
  select class_id,course_id,draft_revision as revision,
    jsonb_agg(distinct task_id order by task_id) as tasks
  from public.class_task_releases group by class_id,course_id,draft_revision
), batch_id as (select gen_random_uuid() as id)
select current_setting('plan_c.source') as source_environment,
  format('["class",%s,%s,%s,"coverage",%s]',to_json(class_id),to_json(course_id),revision,
    to_json(format('classroom:%s:%s:%s:coverage:%s:%s',class_id,course_id,revision,
      chapter->>'id',node->>'id'))) as position_key,
  node->>'id' as source_node_id,null::text as source_revision_id,
  null::text as copy_revision_id,null::jsonb as original_base,null::jsonb as retained_base,
  encode(sha256(convert_to(jsonb_build_array(course_map,tasks)::text,'UTF8')),'hex') as snapshot_digest,
  batch_id.id as batch_id
from issued join public.class_course_editions using(course_id,revision)
cross join batch_id
cross join lateral jsonb_array_elements(course_map->'chapters') chapter
cross join lateral jsonb_array_elements(chapter->'nodes') node
where not course_map ? 'teaching' and not node ? 'revisionId'
  and not exists (select from public.class_course_publications p
    where p.class_id=issued.class_id and p.course_id=issued.course_id and p.revision=issued.revision);
do $$
begin
  if current_setting('plan_c.source') not in ('local','preview') or exists (
    select from pg_temp.audited_positions group by position_key having count(*)>1
  ) then raise exception 'Invalid source or duplicate legacy position'; end if;
end $$;
