-- Run inside the caller's transaction after loading pg_temp.batch from an
-- audited export. Only restore decisions. Never grant access or award evidence.
lock table private.learning_point_migration_ledger in share row exclusive mode;
do $verify$
begin
  if exists(select from pg_temp.batch group by source_environment,position_key having count(*)>1)
    or exists(select from pg_temp.batch where rule_version<>'1.6')
    then raise exception 'Invalid mapping batch'; end if;
  if exists(
    select from pg_temp.batch b join private.learning_point_migration_ledger l
      using(source_environment,position_key)
    where to_jsonb(b) is distinct from to_jsonb(l)
  ) then raise exception 'Conflicting mapping replay'; end if;
  if exists(
    select from pg_temp.batch b
    left join public.knowledge_node_revisions r on r.id=b.source_revision_id and r.node_id=b.source_node_id
    left join public.knowledge_node_revisions t on t.id=b.target_revision_id
    left join private.class_point_copy_sources c on c.node_id=t.node_id and c.revision_id=r.id
    where (b.decision<>'review' and r.id is null)
      or (b.decision='copy' and c.node_id is null)
  ) then raise exception 'Unverified mapping provenance'; end if;
end $verify$;
insert into private.learning_point_migration_ledger
select b.* from pg_temp.batch b where not exists (
  select from private.learning_point_migration_ledger l
  where (l.source_environment,l.position_key)=(b.source_environment,b.position_key)
);
