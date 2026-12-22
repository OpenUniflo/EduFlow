-- Local-only rollback test. Uses a real revision when present, never creates course data.
\set ON_ERROR_STOP on
begin;
do $$
declare
  run_id uuid := gen_random_uuid();
  rev public.knowledge_node_revisions%rowtype;
  actor text;
begin
  foreach actor in array array['anon', 'authenticated', 'service_role'] loop
    if has_table_privilege(actor, 'private.learning_point_migration_ledger', 'SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'Unexpected ledger access for %', actor;
    end if;
  end loop;
  insert into private.learning_point_migration_ledger
    (source_environment,position_key,source_node_id,source_digest,rule_version,batch_id,decision,reason)
  values ('local',run_id::text,'unknown',repeat('a',64),'1.6',run_id,'review','unverified-source');
  begin
    insert into private.learning_point_migration_ledger
      (source_environment,position_key,source_node_id,source_digest,rule_version,batch_id,decision,reason)
    values ('local',run_id::text,'unknown',repeat('b',64),'1.6',gen_random_uuid(),'review','conflict');
    raise exception 'Accepted duplicate source across batches';
  exception when unique_violation then null;
  end;
  select * into rev from public.knowledge_node_revisions limit 1;
  if not found then
    raise notice 'No point revisions available. Reference/copy checks skipped.';
    return;
  end if;
  update private.learning_point_migration_ledger
    set decision='reference', source_node_id=rev.node_id, source_revision_id=rev.id, target_revision_id=rev.id
    where batch_id=run_id;
  begin
    update private.learning_point_migration_ledger set decision='copy' where batch_id=run_id;
    raise exception 'Copy reuses original identity';
  exception when check_violation then null;
  end;
  begin
    update private.learning_point_migration_ledger set source_revision_id=gen_random_uuid()::text where batch_id=run_id;
    raise exception 'Mismatched reference allowed';
  exception when check_violation then null;
  end;
end $$;
rollback;
