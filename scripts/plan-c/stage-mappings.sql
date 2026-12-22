-- Inside a reconciliation transaction, after importing pg_temp.audited_positions
-- from an independently reviewed snapshot. Never infer the original by title.
-- original_base and retained_base contain the original portion only, including
-- the full ordered activity/requirement lists. Additions stay in the snapshot.
lock table private.learning_point_migration_ledger in share row exclusive mode;
create temporary table batch (like private.learning_point_migration_ledger) on commit drop;
with verified as (
  select a.*, l.batch_id as prior_batch, l.recorded_at as prior_time,
    r.id is not null and
    a.original_base - array['activities','requirements'] = jsonb_build_object('title',r.title,'description',r.description,
      'type',r.node_type,'criteria',r.mastery_criteria) and
    jsonb_typeof(a.original_base->'activities')='array' and
    jsonb_typeof(a.original_base->'requirements')='array' and
    jsonb_typeof(a.retained_base)='object' as proven,
    c.node_id is not null and t.node_id<>r.node_id and
      a.retained_base - array['activities','requirements'] = jsonb_build_object(
        'title',t.title,'description',t.description,'type',t.node_type,'criteria',t.mastery_criteria)
      and jsonb_typeof(a.retained_base->'activities')='array'
      and jsonb_typeof(a.retained_base->'requirements')='array' as copied
  from pg_temp.audited_positions a
  left join public.knowledge_node_revisions r on r.node_id=a.source_node_id and r.id=a.source_revision_id
  left join public.knowledge_node_revisions t on t.id=a.copy_revision_id
  left join private.class_point_copy_sources c on c.node_id=t.node_id and c.revision_id=r.id
  left join private.learning_point_migration_ledger l using(source_environment,position_key)
), classified as (
  select *,case when proven is not true then 'review'
    when original_base=retained_base then 'reference'
    when copied then 'copy' else 'review' end as action
  from verified
)
insert into batch(source_environment,position_key,source_node_id,source_revision_id,source_digest,
    rule_version,batch_id,decision,reason,target_revision_id,recorded_at)
select source_environment,position_key,source_node_id,source_revision_id,
  encode(sha256(convert_to(jsonb_build_array(source_node_id,source_revision_id,
    original_base,retained_base,snapshot_digest)::text,'UTF8')),'hex'),
  '1.6',coalesce(prior_batch,batch_id),action,
  case when proven is not true then 'unverified-source' when action='review' then 'unverified-copy' end,
  case action when 'reference' then source_revision_id when 'copy' then copy_revision_id end,
  coalesce(prior_time,transaction_timestamp())
from classified;
do $$
begin
  if exists(select from pg_temp.audited_positions where source_environment is null or snapshot_digest is null
    or snapshot_digest !~ '^[0-9a-f]{64}$' or source_environment not in ('local','preview')) then
    raise exception 'Invalid source snapshot'; end if;
end $$;
-- Inspect the counts before replay. A review row grants nothing.
select decision,reason,count(*) from pg_temp.batch group by decision,reason order by decision,reason;
