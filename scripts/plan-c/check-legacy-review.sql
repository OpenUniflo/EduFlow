-- Assertions for check-upgrade.sh after the second staging pass.
create temporary view task_report as
select t.* from upgrade_report cross join lateral jsonb_to_recordset(reconciliation->'legacyTaskPositions')
  t(origin text,class_id uuid,course_id text,revision text,task_id text,round_id uuid,release_id uuid,
    positions jsonb,decision text,reason text) where origin='class';
do $$
declare original_student uuid;
begin
  if (select count(*) from private.learning_point_migration_ledger)<>3
    or (select count(*) from private.learning_point_migration_ledger where position_key::jsonb->>3='1')<>1
    or exists(select from private.learning_point_migration_ledger l
        where l.decision<>'review' or l.target_revision_id is not null
          or not exists(select from first_review f where to_jsonb(l)=to_jsonb(f)))
    or not exists (
      select from private.learning_point_migration_ledger l
      join first_review f on to_jsonb(l)=to_jsonb(f)
      where l.position_key::jsonb->>3='1' and l.source_environment='local' and l.decision='review'
        and l.reason='unverified-source' and l.target_revision_id is null
        and l.source_node_id='legacy-position'
        and l.position_key::jsonb->>4='coverage'
        and l.position_key::jsonb->>5 like '%:coverage:chapter:legacy-position'
    ) or exists(select from public.class_course_access)
      or exists(select from public.user_knowledge_states)
    then raise exception 'Legacy review changed identity, access or progress'; end if;
  -- Every release retains its original identity, even with no position.
  if (select count(*) from task_report)<>5
    or exists(
      select 1 from public.class_task_releases r left join task_report t
        on (t.class_id,t.course_id,t.revision,t.task_id,t.round_id,t.release_id)=
           (r.class_id,r.course_id,r.draft_revision::text,r.task_id,r.round_id,r.id)
      where t.release_id is null)
    or (select count(*) from task_report where revision='1' and task_id='legacy'
      and decision='history-only' and reason is null and positions=
        '[{"chapterId":"chapter","chapterOrdinal":1,"pointId":"legacy-position","pointOrdinal":1,"taskOrdinal":1}]')<>2
    or not exists(select from task_report where revision='1' and task_id='sample-unplaced'
      and decision='review' and reason='missing-from-map' and positions='[]')
    or not exists(select from task_report where revision='2' and task_id='sample-unplaced'
      and decision='history-only' and reason is null and positions=
        '[{"chapterId":"later","chapterOrdinal":2,"pointId":"draft-legacy-hidden","pointOrdinal":1,"taskOrdinal":1}]')
    or not exists(select from task_report where revision='2' and task_id='legacy'
      and release_id is null and round_id is null and reason='not-issued')
    then raise exception 'Task absent from report or placed from the wrong version'; end if;

  select distinct d.student_id into strict original_student
    from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
    where r.draft_revision=1;
  if exists(select from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
      where d.student_id=original_student and r.draft_revision<>1)
    or not exists(select from public.knowledge_nodes where id='draft-legacy-hidden' and scope='user')
    or exists(select from public.class_map_points where viewer_id=original_student)
    then raise exception 'Hidden chapter changed visibility'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',original_student::text,true);
  if exists(select from public.knowledge_nodes where id='draft-legacy-hidden')
    or exists(select from public.knowledge_node_revisions where node_id='draft-legacy-hidden')
    then raise exception 'Original private point became readable'; end if;
  reset role;
end $$;
rollback;
