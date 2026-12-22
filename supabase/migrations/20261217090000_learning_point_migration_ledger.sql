-- Private reconciliation ledger. No catalog changes, grants to learners or backfill.
-- A position key is scoped to the source class/course/revision by planPointMigration.
create table private.learning_point_migration_ledger (
  source_environment text not null check (btrim(source_environment) <> ''),
  position_key text not null check (btrim(position_key) <> ''),
  source_node_id text not null check (btrim(source_node_id) <> ''),
  source_revision_id text,
  source_digest text not null check (source_digest ~ '^[0-9a-f]{64}$'),
  rule_version text not null check (btrim(rule_version) <> ''),
  batch_id uuid not null,
  decision text not null check (decision in ('reference', 'copy', 'review')),
  reason text,
  target_revision_id text references public.knowledge_node_revisions(id),
  recorded_at timestamptz not null default now(),
  primary key (source_environment, position_key),
  check (case when decision = 'review'
    then target_revision_id is null and nullif(btrim(reason), '') is not null
    else nullif(btrim(source_revision_id), '') is not null and target_revision_id is not null end)
);
create index learning_point_migration_batch on private.learning_point_migration_ledger(batch_id);
create index learning_point_migration_target on private.learning_point_migration_ledger(target_revision_id);
alter table private.learning_point_migration_ledger enable row level security;
revoke all on private.learning_point_migration_ledger from public, anon, authenticated, service_role;

-- Only the migration role writes this ledger. Resolve identity from the canonical
-- revision, so a copied point can never be recorded as the original.
create function private.check_learning_point_mapping() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  target_node text;
begin
  if new.decision = 'review' then return new; end if;
  select node_id into strict target_node from public.knowledge_node_revisions
    where id = new.target_revision_id;
  if new.decision = 'reference' and
     (target_node <> new.source_node_id or new.target_revision_id <> new.source_revision_id) then
    raise check_violation using message = 'Reference must preserve the source point and revision';
  end if;
  if new.decision = 'copy' and target_node = new.source_node_id then
    raise check_violation using message = 'Copy requires an independent point identity';
  end if;
  return new;
end $$;
revoke all on function private.check_learning_point_mapping() from public, anon, authenticated, service_role;
create trigger check_learning_point_mapping before insert or update on private.learning_point_migration_ledger
  for each row execute function private.check_learning_point_mapping();
