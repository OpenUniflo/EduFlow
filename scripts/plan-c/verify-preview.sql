-- Post-upgrade only. No user IDs, course titles, files or credentials in results.
\set ON_ERROR_STOP on
begin transaction isolation level repeatable read read only;
set local statement_timeout='30s';
set local lock_timeout='2s';
do $verify$
declare
  obj regclass;
  who text;
  fn regprocedure;
  name text;
begin
  if exists(select from public.courses c where c.lifecycle='published' and not c.class_scoped
    and not exists(select from public.course_curricula m where m.course_id=c.id))
    then raise exception 'Published course has no curriculum'; end if;
  if not exists(select from pg_policy where polrelid='public.course_authoring_drafts'::regclass
    and polname='course_draft_author_read' and not polpermissive and polcmd='r')
    or not exists(select from pg_class where oid='public.course_authoring_drafts'::regclass and relrowsecurity)
    or has_table_privilege('authenticated','public.course_authoring_drafts','insert,update,delete') then
    raise exception 'Course draft ownership guard missing';
  end if;
  if exists(
    select from (values
      ('public.class_course_point_positions'::regclass,'pin_class_micro_steps','private.pin_class_micro_steps()'::regprocedure),
      ('public.learning_attempts'::regclass,'capture_practice_terms','private.capture_practice_terms()'::regprocedure),
      ('public.learning_attempts'::regclass,'pin_platform_inputs','private.pin_platform_inputs()'::regprocedure),
      ('public.performance_results'::regclass,'guard_practice_terms','private.guard_practice_terms()'::regprocedure),
      ('public.work_standard_proofs'::regclass,'guard_supplemental_terms','private.guard_supplemental_terms()'::regprocedure),
      ('public.class_course_editions'::regclass,'record_platform_class_copies','private.record_platform_class_copies()'::regprocedure),
      ('public.curriculum_coverages'::regclass,'guard_public_class_point','private.guard_public_class_point()'::regprocedure),
      ('public.course_authoring_drafts'::regclass,'save_class_draft_points','private.save_class_draft_points()'::regprocedure),
      ('public.course_authoring_drafts'::regclass,'verify_class_point_copy_sources','private.verify_class_point_copy_sources()'::regprocedure)
    ) expected(rel,guard,proc) where not exists (
      select from pg_trigger t where t.tgrelid=expected.rel and t.tgname=expected.guard
        and t.tgfoid=expected.proc and t.tgenabled in ('O','A'))
  ) then raise exception 'Missing active copy, publication or assessment guard'; end if;
  if exists(select from public.curriculum_coverages p join public.courses c on c.id=p.course_id
    join public.knowledge_nodes n on n.id=p.node_id where c.course_type='standard' and not c.class_scoped
      and n.scope='user' and n.provenance @> '[{"source":"class-course"}]'::jsonb)
    then raise exception 'Private class identity in public curriculum'; end if;
  if exists(select from private.class_point_copy_sources s
    join public.knowledge_node_revisions r on r.id=s.revision_id
    where s.node_id=r.node_id) then raise exception 'Copy reuses original identity'; end if;
  foreach obj in array array[
    'public.class_course_access'::regclass,'public.class_course_publications'::regclass,
    'public.class_course_point_positions'::regclass,'public.class_point_readings'::regclass,
    'public.active_class_editions'::regclass,'public.visible_class_deliveries'::regclass,
    'public.visible_class_readings'::regclass,'public.class_map_points'::regclass,
    'public.class_draft_map_points'::regclass,'public.class_point_audience'::regclass,
    'public.class_task_rounds'::regclass,'private.class_external_prerequisites'::regclass,
    'private.legacy_course_micro'::regclass,'private.course_micro_signatures'::regclass,
    'private.class_maintenance_log'::regclass,'private.class_micro_steps'::regclass,'private.issued_micro_step_status'::regclass,
    'private.class_point_copy_sources'::regclass,'private.class_reading_ticks'::regclass,
    'private.class_reading_windows'::regclass,'private.class_review_log'::regclass,
    'private.learning_point_migration_ledger'::regclass,'private.micro_progress_review'::regclass,
    'private.micro_revision_proofs'::regclass,'private.micro_step_versions'::regclass,'private.native_micro_step_versions'::regclass,
    'private.practice_output_bodies'::regclass,'private.practice_output_links'::regclass,
    'private.platform_submission_inputs'::regclass,'private.platform_output_scopes'::regclass,'private.available_output_tasks'::regclass,
    'private.platform_attempt_terms'::regclass,'private.practice_outputs'::regclass,'private.submission_output_references'::regclass
  ] loop
    if exists(select from pg_class where oid=obj and relnamespace='public'::regnamespace
      and relkind='r' and not relrowsecurity) then raise exception 'RLS disabled on %',obj; end if;
    foreach who in array array['anon','authenticated','service_role'] loop
      if who='service_role' and exists(select from pg_class where oid=obj and relnamespace='public'::regnamespace) then
        if not has_table_privilege(who,obj,'select') then raise exception 'Server cannot read %',obj; end if;
        continue;
      end if;
      if has_any_column_privilege(who,obj,'SELECT,INSERT,UPDATE,REFERENCES')
        or has_table_privilege(who,obj,'DELETE,TRUNCATE,TRIGGER') then
        raise exception 'Unexpected direct access for % on %',who,obj;
      end if;
    end loop;
  end loop;
  if not exists(select from pg_policies where schemaname='public' and tablename='micro_learning_paths'
      and policyname='issued_class_micro_read' and cmd='SELECT' and roles=array['authenticated'::name])
    or (select count(distinct proname) from pg_proc where pronamespace='public'::regnamespace and proname in
      ('start_micro_for_route_v2','record_micro_step_attempt_v2','record_micro_step_completion_v2')
      and strpos(prosrc,'issued_access:=public.require_micro_context(p_user_id,effective_course,'||
        case when proname='record_micro_step_completion_v2' then 'path_record' else 'p' end||
        '.knowledge_id,p_expected_version_id,p_route_node_ids,p_path_id,'||
        case when proname='start_micro_for_route_v2' then 'null' else 'p_step_id' end||');')>0)<>3
    or exists(select from public.micro_learning_paths p join public.courses c on c.id=p.course_id
      where p.class_edition and not c.class_scoped)
    then raise exception 'Class Micro access invariant failed'; end if;
  fn:='public.record_micro_step_completion_v2(uuid,text,text,text,text,text[],uuid)'::regprocedure;
  if to_regprocedure('public.assert_micro_context(uuid,text,text,uuid,text[],text)') is not null
    or to_regprocedure('public.backfill_micro_learning_state()') is not null
    or to_regprocedure('public.class_micro_progress(uuid)') is not null
    or to_regprocedure('public.create_personal_course_draft(uuid,text,text,text[],jsonb)') is not null
    or exists(select from unnest(array['anon','authenticated','service_role']) role_name
      where has_function_privilege(role_name,fn,'EXECUTE'))
    or not exists(select from pg_proc p
      where p.oid='public.record_micro_step_attempt_v2(uuid,text,text,text,text,text,jsonb,boolean,text,text,integer,uuid,jsonb,text[],uuid)'::regprocedure
        and p.prosecdef and has_function_privilege(p.proowner,fn,'EXECUTE')
        and strpos(p.prosrc,'record_micro_step_completion_v2(')>0)
    then raise exception 'Unexpected teaching command or Micro completion access'; end if;
  foreach name in array array['record_course_activity','personal_publication_stamp','publish_personal_and_join',
    'platform_grant_times','create_personal_course_draft_for_brief','require_micro_context',
    'start_micro_for_route_v2','record_micro_step_attempt_v2',
    'class_external_blocks','class_issued_micro_progress','teacher_issued_micro','micro_progress_gaps','micro_edition_match','practice_review_courses','review_submission_basis','start_practice','record_browser_assignment_review',
    'record_conversation_assignment_attempt','record_conversation_action_assignment_attempt','practice_tasks','practice_coverages','class_output_connections',
    'classwork_latest_receipts','classwork_navigation','complete_class_point_reading','observe_class_reading','platform_reading','platform_reading_results','effective_class_readings',
    'open_platform_outputs','platform_output_task','platform_submitted_inputs','practice_input_candidates','platform_output_connections',
    'practice_output_receipt','practice_output_trace','practice_outputs_for','publish_class_course','copy_class_course','set_class_course_lifecycle','publish_platform_tasks','review_class_submission',
    'revoke_practice_output','save_linked_practice_output','save_practice_output','start_class_delivery',
    'submit_class_artifact','submit_with_practice_outputs','submitted_practice_outputs','withdraw_class_submission']
  loop
    select oid::regprocedure into strict fn from pg_proc where pronamespace='public'::regnamespace and proname=name;
    if not has_function_privilege('service_role',fn,'EXECUTE')
      or has_function_privilege('anon',fn,'EXECUTE') or has_function_privilege('authenticated',fn,'EXECUTE') then
      raise exception 'Incorrect API permissions for %',fn;
    end if;
  end loop;
  if to_regprocedure('public.record_course_activity(uuid,text,text,text,text,text,text,text,text[],text)') is null
    or not exists(select from pg_trigger where tgrelid='public.user_course_states'::regclass
        and tgname='user_course_activity_version' and tgfoid='private.advance_course_activity_version()'::regprocedure
        and tgenabled in ('O','A'))
    or to_regprocedure('public.personal_publication_stamp(uuid,text)') is null
    or to_regprocedure('public.publish_personal_and_join(uuid,text,text,text,text,boolean)') is null
    or exists(select from unnest(array['anon','authenticated','service_role']) role_name
      cross join unnest(array['private.progress_source(uuid,text)'::regprocedure,
        'private.reading_segments(text,text,jsonb)'::regprocedure,'private.check_recent_lesson()'::regprocedure,
        'private.advance_course_activity_version()'::regprocedure,
        'private.keep_issued_course(text,uuid)'::regprocedure,'private.unpinned_reading_source(text)'::regprocedure]) helper(id)
      where has_function_privilege(role_name,helper.id,'EXECUTE'))
    then raise exception 'Missing course activity command or unexpected direct helper access'; end if;
  if to_regprocedure('public.select_edge_action(uuid,text,uuid,uuid,timestamptz,timestamptz,text)') is not null
    or to_regprocedure('public.select_edge_action_v2(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid)') is not null
    or to_regprocedure('public.transition_edge_action_run(uuid,uuid,text,uuid)') is not null
    or to_regprocedure('public.transition_edge_action_run_v2(uuid,uuid,text)') is not null
    or to_regprocedure('public.is_capability_action_root(text)') is not null
    or to_regprocedure('public.platform_input_availability(uuid,text,text)') is not null
    or to_regprocedure('public.require_action_source(uuid,text)') is not null
    then raise exception 'Obsolete action or availability signature'; end if;
  if to_regprocedure('public.select_route_action_v3(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid)') is not null
      or (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='select_route_action_v3')<>1
      or not exists(select from pg_proc where oid='public.select_route_action_v3(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid,text,timestamptz)'::regprocedure and pronargdefaults=4)
      then raise exception 'Unexpected v3 selection signature'; end if;
  fn:='private.transition_authorized_action(uuid,uuid,text,uuid,text)'::regprocedure;
  if exists(select from pg_proc p where p.oid in (
        fn, 'public.select_route_action_v3(uuid,text,uuid,uuid,timestamptz,timestamptz,uuid,uuid,uuid,text,timestamptz)'::regprocedure,
        'public.transition_route_action_v3(uuid,uuid,text,uuid)'::regprocedure,
        'public.sync_action_micro_run(uuid,uuid)'::regprocedure)
      and (p.prosecdef or not has_function_privilege('service_role',p.oid,'EXECUTE')
        or has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')))
    or not exists(select from pg_depend where classid='pg_proc'::regclass and refclassid='pg_proc'::regclass
      and objid='public.transition_route_action_v3(uuid,uuid,text,uuid)'::regprocedure and refobjid=fn)
    or not exists(select from pg_proc where oid='public.start_practice(uuid,text,text,uuid,text,uuid,uuid)'::regprocedure
      and prosecdef and strpos(prosrc,'private.transition_authorized_action(p_actor,p_run,''start'',p_route,p_task)')>0)
    then raise exception 'Route actions must use the service invoker and the authorized practice start'; end if;
  if to_regprocedure('public.start_practice(uuid,text,text,uuid,text,uuid,uuid)') is null
    or to_regprocedure('public.record_browser_assignment_review(uuid,text,text,text,jsonb,text)') is null
    or exists(select from unnest(array['anon','authenticated','service_role']) role_name
      where has_function_privilege(role_name,'public.start_assignment_learning_state(uuid,text,text)','EXECUTE')
        or has_schema_privilege(role_name,'private','USAGE'))
    or exists(select from unnest(array['anon','authenticated']) role_name
      where has_function_privilege(role_name,'private.assert_practice_start_scope(uuid,text,text,text,text)','EXECUTE'))
    or not has_function_privilege('service_role','private.assert_practice_start_scope(uuid,text,text,text,text)','EXECUTE')
    or not exists(select from pg_depend
      where classid='pg_proc'::regclass and refclassid='pg_proc'::regclass
        and objid='public.record_browser_assignment_review(uuid,text,text,text,jsonb,text)'::regprocedure
        and refobjid='private.assert_practice_start_scope(uuid,text,text,text,text)'::regprocedure)
    then raise exception 'Missing atomic practice start or unexpected direct access'; end if;
  if to_regprocedure('public.record_conversation_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text)') is not null
    or to_regprocedure('public.record_conversation_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text)') is not null
    or to_regprocedure('public.record_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text)') is not null
    or to_regprocedure('public.record_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text)') is not null
    or to_regprocedure('private.write_practice_attempt(uuid,text,text,uuid,boolean,text,jsonb,text,numeric,jsonb,text)') is not null
    then raise exception 'Obsolete practice write signature'; end if;
  if has_schema_privilege('service_role','private','usage') or exists(
    select from pg_proc p where p.oid in (
      'private.write_practice_attempt(uuid,text,text,uuid,text,jsonb,text,numeric,jsonb,text)'::regprocedure,
      'public.record_conversation_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure,
      'public.record_conversation_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure,
      'public.record_browser_assignment_review(uuid,text,text,text,jsonb,text)'::regprocedure)
      and (p.prosecdef or has_function_privilege('anon',p.oid,'execute')
        or has_function_privilege('authenticated',p.oid,'execute')
        or not has_function_privilege('service_role',p.oid,'execute'))
  ) then raise exception 'Practice commands must use the original service-only invoker permissions'; end if;
  fn:='private.checked_practice_receipt(uuid,text,text,uuid,text,text,uuid,boolean)'::regprocedure;
  if has_function_privilege('anon',fn,'EXECUTE') or has_function_privilege('authenticated',fn,'EXECUTE')
    or not has_function_privilege('service_role',fn,'EXECUTE')
    or exists(
      select from unnest(array[
        'public.record_conversation_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure,
        'public.record_conversation_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure
      ]) command(id)
      cross join unnest(array[fn,'private.write_practice_attempt(uuid,text,text,uuid,text,jsonb,text,numeric,jsonb,text)'::regprocedure]) dependency(id)
      where not exists(select from pg_depend where classid='pg_proc'::regclass and refclassid='pg_proc'::regclass
        and objid=command.id and refobjid=dependency.id)
    ) or not exists(select from pg_depend
      where classid='pg_proc'::regclass and refclassid='pg_proc'::regclass
        and objid='public.record_browser_assignment_review(uuid,text,text,text,jsonb,text)'::regprocedure
        and refobjid='public.record_conversation_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure)
    then raise exception 'Incorrect practice receipt binding or access'; end if;
  if exists(select from unnest(array['anon','authenticated','service_role']) role_name
    where has_function_privilege(role_name,'private.matches_practice_source(jsonb,text,text,boolean)','EXECUTE')) then
    raise exception 'Input matching is internal only';
  end if;
  if exists(select from unnest(array['anon','authenticated','service_role']) role_name
    where has_function_privilege(role_name,'private.shared_micro_ready(uuid,text,text)','EXECUTE'))
    or position('private.shared_micro_ready' in pg_get_functiondef(
      'public.record_micro_step_completion_v2(uuid,text,text,text,text,text[],uuid)'::regprocedure))=0
    or position('private.shared_micro_ready' in pg_get_functiondef(
      'public.recompute_knowledge_mastery(uuid,text,text)'::regprocedure))=0 then
    raise exception 'Missing shared Micro guard or unexpected role access';
  end if;
  if exists(select from unnest(array['anon','authenticated','service_role']) role_name
    where has_function_privilege(role_name,'private.publish_micro_edits(text,jsonb)','EXECUTE'))
    or position('private.publish_micro_edits' in pg_get_functiondef('public.publish_course_authoring_draft(text,integer)'::regprocedure))=0
    then raise exception 'Unsafe micro publication'; end if;
  if exists(select from private.class_review_log l
    join public.class_task_submissions s on s.id=l.submission_id
    join public.class_task_deliveries d on d.id=s.delivery_id
    where (l.reviewed_at,l.feedback,l.decision,l.release_id) is distinct from
      (s.reviewed_at,s.feedback,s.status,d.release_id)) then raise exception 'Review history mismatch'; end if;
end $verify$;
select count(*) as reviews, count(*) filter(where l.submission_id is null) as reviews_without_attribution
from public.class_task_submissions s left join private.class_review_log l on l.submission_id=s.id
where s.status in ('accepted','needs_revision');
select decision,count(*) from private.learning_point_migration_ledger group by decision order by decision;
rollback;
