-- Assertions for check-upgrade.sh after the second staging pass.
do $$
begin
  if (select count(*) from private.learning_point_migration_ledger)<>1
    or not exists (
      select from private.learning_point_migration_ledger l
      join first_review f on to_jsonb(l)=to_jsonb(f)
      where l.source_environment='local' and l.decision='review'
        and l.reason='unverified-source' and l.target_revision_id is null
        and l.source_node_id='legacy-position'
        and l.position_key::jsonb->>4='coverage'
        and l.position_key::jsonb->>5 like '%:coverage:chapter:legacy-position'
    ) or exists(select from public.class_course_access)
      or exists(select from public.user_knowledge_states)
    then raise exception 'Legacy review changed identity, access or progress'; end if;
end $$;
rollback;
