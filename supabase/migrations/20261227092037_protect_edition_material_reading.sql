-- Reading follows the same edition as the authorized course. Keep the real
-- membership and material rows, even when a later edition has different IDs.
-- These lookups are private. Frozen content never crosses the API boundary.
create function private.progress_source(p_actor uuid,p_course text)
returns table(course_revision text,original jsonb)
language plpgsql set search_path='' as $$
declare c public.courses;
begin
  select * into c from public.courses t where t.id=p_course and t.lifecycle='published'
    and not t.class_scoped and (t.course_type='standard' or t.course_type='personal' and t.owner_user_id=p_actor)
    for share;
  if not found or p_actor is null then raise insufficient_privilege; end if;
  select e.revision,e.content into course_revision,original
    from public.platform_course_editions(p_actor,array[p_course]) e;
  if not found then
    if exists(select from private.platform_enrollments where student_id=p_actor and course_id=p_course)
      then raise exception 'reading_edition_changed' using errcode='PT409'; end if;
    course_revision:=c.revision;
  elsif original#>>'{courses,id}' is distinct from p_course
    or original#>>'{courses,revision}' is distinct from course_revision
    or exists(select from unnest(array['materials','material_segments','material_knowledge_coverages',
        'curriculum_coverages','curriculum_lessons']) item where jsonb_typeof(original->item) is distinct from 'array')
    then raise exception 'reading_edition_changed' using errcode='PT409';
  end if;
  return next;
end $$;

-- A lesson comes from the segment's knowledge coverage. An unlinked segment
-- still exists and can be viewed directly, without inventing a lesson.
create function private.reading_segments(p_course text,p_material text,p_original jsonb)
returns table(segment text,position_no integer,node text,lesson text)
language sql stable set search_path='' as $$
  with materials as (
    select m.id from public.materials m where p_original is null and (m.course_id,m.id)=(p_course,p_material)
    union all select m.id from jsonb_to_recordset(p_original->'materials') m(course_id text,id text)
      where (m.course_id,m.id)=(p_course,p_material)
  ), segments as (
    select s.id,s.display_order from public.material_segments s
      where p_original is null and (s.course_id,s.material_id)=(p_course,p_material)
    union all select s.id,s.display_order from jsonb_to_recordset(p_original->'material_segments')
      s(course_id text,material_id text,id text,display_order integer)
      where (s.course_id,s.material_id)=(p_course,p_material)
  ), positions as (
    select k.segment_id,k.node_id,c.lesson_id from public.material_knowledge_coverages k
      join public.curriculum_coverages c using(course_id,node_id)
      where p_original is null and (k.course_id,k.material_id)=(p_course,p_material)
    union all
    select k.segment_id,k.node_id,c.lesson_id from jsonb_to_recordset(p_original->'material_knowledge_coverages')
      k(course_id text,material_id text,segment_id text,node_id text)
    join jsonb_to_recordset(p_original->'curriculum_coverages') c(course_id text,node_id text,lesson_id text)
      using(course_id,node_id)
    join jsonb_to_recordset(p_original->'curriculum_lessons') l(course_id text,id text)
      on l.course_id=c.course_id and l.id=c.lesson_id
    where (k.course_id,k.material_id)=(p_course,p_material)
  )
  select s.id,s.display_order,p.node_id,p.lesson_id from segments s left join positions p on p.segment_id=s.id
    where (select count(*) from materials)=1 and not exists(
      select from segments group by id having id is null or count(*)<>1)
$$;
revoke all on function private.progress_source(uuid,text),private.reading_segments(text,text,jsonb)
  from public,anon,authenticated,service_role;

-- The three foreign keys only pointed to the *live* edition. Keep the
-- user/course and material-to-membership foreign keys, and require the exact
-- selected lesson and segment identities for both legacy and new writers.
alter table public.user_course_states drop constraint user_course_states_course_id_recent_lesson_id_fkey;
alter table public.user_material_states
  drop constraint user_material_states_course_id_material_id_fkey,
  drop constraint user_material_states_course_id_material_id_recent_segment__fkey;

create function private.check_recent_lesson() returns trigger language plpgsql security definer set search_path='' as $$
declare source jsonb;
begin
  select original into strict source from private.progress_source(new.user_id,new.course_id);
  if not exists(select from public.curriculum_lessons l where source is null and (l.course_id,l.id)=(new.course_id,new.recent_lesson_id)
      union all select from jsonb_to_recordset(source->'curriculum_lessons') l(course_id text,id text)
        where (l.course_id,l.id)=(new.course_id,new.recent_lesson_id)) then
    raise exception 'invalid_reading_lesson' using errcode='22023';
  end if;
  return new;
end $$;
revoke all on function private.check_recent_lesson() from public,anon,authenticated,service_role;
create trigger check_recent_lesson before insert or update of recent_lesson_id,user_id,course_id on public.user_course_states
  for each row when(new.recent_lesson_id is not null) execute function private.check_recent_lesson();

create or replace function public.observe_material_reading() returns trigger language plpgsql security definer set search_path='' as $$
declare
  previous_completed jsonb:='[]';previous_seen jsonb:='[]';previous_segment text;
  source jsonb; segments text[];
begin
  select original into strict source from private.progress_source(new.user_id,new.course_id);
  select array_agg(distinct segment) into segments from private.reading_segments(new.course_id,new.material_id,source);
  if segments is null or (new.recent_segment_id is not null and new.recent_segment_id<>all(segments))
    or exists(select from jsonb_array_elements(new.viewed_segment_ids||new.completed_segment_ids) s
      where jsonb_typeof(s)<>'string' or (s#>>'{}')<>all(segments)) then
    raise exception 'invalid_material_segment' using errcode='22023';
  end if;
  if tg_op='UPDATE' then
    previous_completed:=old.completed_segment_ids;previous_seen:=old.viewed_segment_ids;previous_segment:=old.recent_segment_id;
  end if;
  insert into public.material_reading_history(user_id,course_id,material_id,segment_id,kind)
    select new.user_id,new.course_id,new.material_id,events.segment,events.kind from (
      select new.recent_segment_id as segment,'open' as kind
        where new.recent_segment_id is not null and new.recent_segment_id is distinct from previous_segment
      union
      select v,'view' from jsonb_array_elements_text(new.viewed_segment_ids)v where not (previous_seen ? v)
      union
      select v,'complete' from jsonb_array_elements_text(new.completed_segment_ids)v where not (previous_completed ? v)
    ) events;
  return new;
end $$;

-- Keep one concurrency token per learner and course. Existing rows retain a
-- NULL token ("initial") until the first change. A missing row is "none".
alter table public.user_course_states add column activity_version uuid;

create function private.advance_course_activity_version() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' or (new.user_id,new.course_id,new.is_active,new.recent_lesson_id,new.updated_at)
      is distinct from (old.user_id,old.course_id,old.is_active,old.recent_lesson_id,old.updated_at) then
    new.activity_version:=gen_random_uuid();
  else
    new.activity_version:=old.activity_version;
  end if;
  return new;
end $$;
revoke all on function private.advance_course_activity_version() from public,anon,authenticated,service_role;
create trigger user_course_activity_version before insert or update on public.user_course_states
  for each row execute function private.advance_course_activity_version();

-- The command is called only after a session/RLS read. Lock the selected
-- course before its membership, as in publication. The actor, version and
-- location are independently checked here, including on a repeated request.
create function public.record_course_activity(
  p_actor uuid,p_course text,p_revision text,p_operation text,
  p_material text default null,p_node text default null,p_segment text default null,
  p_lesson text default null,p_viewed text[] default null,p_activity_version text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  issued text; source jsonb; all_segments text[]; at_node boolean; at_lesson boolean;
  previous public.user_material_states; saved public.user_material_states; membership public.user_course_states;
  seen jsonb; fraction integer; touched boolean:=false; changed boolean:=false; stamp timestamptz;
  position_changed boolean; observed text;
begin
  select * into strict issued,source from private.progress_source(p_actor,p_course);
  if p_revision is distinct from issued then
    -- An old reader never supplied a revision. Only accept an unambiguous,
    -- already enrolled first edition, still the currently published version.
    if p_revision is not null or p_operation is distinct from 'read' or source is null or
      not exists(select from private.platform_enrollments e join public.courses c
        on (c.id,c.revision)=(e.course_id,e.revision)
        where (e.student_id,e.course_id,e.revision)=(p_actor,p_course,issued)) or
      exists(select from private.platform_editions e where e.course_id=p_course and e.revision<>issued)
    then raise exception 'reading_edition_changed' using errcode='PT409'; end if;
  end if;
  if p_operation is null or p_operation not in ('join','leave','open','read')
    or (p_operation in ('join','leave') and (p_material is not null or p_node is not null or p_segment is not null))
    or (p_operation='open' and p_node is null) or (p_operation='read' and (p_segment is null or p_node is not null))
    or (p_operation<>'read' and (p_lesson is not null or p_viewed is not null))
    then raise invalid_parameter_value; end if;
  if p_operation in ('open','read') then
    select array_agg(distinct segment),
      bool_or(node=p_node and (p_segment is null or segment=p_segment)),
      bool_or(lesson=p_lesson and segment=p_segment)
      into all_segments,at_node,at_lesson from private.reading_segments(p_course,p_material,source);
    if all_segments is null or (p_operation='open' and at_node is not true)
      then raise exception 'material_learning_unavailable' using errcode='P0002'; end if;
    if p_lesson is not null and at_lesson is not true
      then raise exception 'invalid_reading_lesson' using errcode='22023'; end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('course-activity:'||p_actor::text||':'||p_course,0));
  select * into membership from public.user_course_states
    where user_id=p_actor and course_id=p_course for update;
  if p_operation='leave' and not found then
    raise exception 'course_membership_not_found' using errcode='P0002';
  end if;
  if p_operation='read' then
    if not p_segment=any(all_segments) or exists(select from unnest(p_viewed) v where v is null or v<>all(all_segments))
      then raise exception 'invalid_material_segment' using errcode='22023'; end if;
    select * into previous from public.user_material_states
      where (user_id,course_id,material_id)=(p_actor,p_course,p_material) for update;
    if previous.recent_segment_id<>all(all_segments)
      or exists(select from jsonb_array_elements(previous.viewed_segment_ids||previous.completed_segment_ids) v
        where jsonb_typeof(v)<>'string' or (v#>>'{}')<>all(all_segments))
      then raise exception 'reading_edition_changed' using errcode='PT409'; end if;

    -- Merge observed IDs, never a percentage, lesson timestamp or completion
    -- claim supplied by a client. A different tab may have read other pages.
    select jsonb_agg(s order by s) filter(where viewed),
      round(100.0*count(*) filter(where viewed or previous.completed_segment_ids ? s)/count(*))::integer
    into seen,fraction from (
      select s,s=p_segment or s=any(p_viewed) or previous.viewed_segment_ids ? s as viewed from unnest(all_segments) s
    ) views;
    touched:=previous.material_id is null or previous.recent_segment_id is distinct from p_segment
      or not coalesce(previous.viewed_segment_ids @> seen,false);
  end if;
  changed:=membership.course_id is null or membership.is_active is distinct from (p_operation<>'leave');
  position_changed:=p_lesson is not null and membership.recent_lesson_id is distinct from p_lesson;
  observed:=case when membership.course_id is null then 'none'
    else coalesce(membership.activity_version::text,'initial') end;
  -- A delayed first delivery and a retry both refer to the original state.
  -- Allow a redundant readback, but never replay a superseded change.
  if (changed or touched or position_changed) and p_activity_version is distinct from observed then
    raise exception 'course_activity_changed' using errcode='PT409';
  end if;
  stamp:=clock_timestamp();
  if p_operation='leave' then
    if changed then
      update public.user_course_states set is_active=false,updated_at=stamp
        where user_id=p_actor and course_id=p_course returning * into strict membership;
    end if;
  elsif changed or touched or position_changed then
    insert into public.user_course_states(user_id,course_id,is_active,updated_at,recent_lesson_id)
      values(p_actor,p_course,true,stamp,p_lesson)
      on conflict(user_id,course_id) do update set is_active=true,updated_at=stamp,
        recent_lesson_id=coalesce(p_lesson,user_course_states.recent_lesson_id)
      where not user_course_states.is_active or touched or
        (p_lesson is not null and user_course_states.recent_lesson_id is distinct from p_lesson)
      returning * into membership;
    if not found then
      changed:=false;
      select * into strict membership from public.user_course_states where user_id=p_actor and course_id=p_course;
    end if;
  end if;
  if touched then
    insert into public.user_material_states(user_id,course_id,material_id,recent_segment_id,viewed_segment_ids,progress,updated_at)
      values(p_actor,p_course,p_material,p_segment,seen,fraction,stamp)
      on conflict(user_id,course_id,material_id) do update set recent_segment_id=p_segment,
        viewed_segment_ids=seen,progress=fraction,updated_at=stamp
      returning * into strict saved;
  else saved:=previous; end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'userId',p_actor,'courseId',p_course,'revision',issued,'isActive',membership.is_active,
    'activityVersion',coalesce(membership.activity_version::text,'initial'),
    'activityMatched',p_activity_version is not distinct from observed,
    'updatedAt',membership.updated_at,'recentLessonId',membership.recent_lesson_id,'changed',changed,
    'materialStates',case when p_operation='read' then jsonb_build_object(p_material,jsonb_build_object(
      'materialId',p_material,'recentSegmentId',saved.recent_segment_id,'viewedSegmentIds',saved.viewed_segment_ids,
      'completedSegmentIds',saved.completed_segment_ids,'progress',saved.progress,'updatedAt',saved.updated_at
    )) else '{}'::jsonb end));
end $$;
revoke all on function public.record_course_activity(uuid,text,text,text,text,text,text,text,text[],text) from public,anon,authenticated,service_role;
grant execute on function public.record_course_activity(uuid,text,text,text,text,text,text,text,text[],text) to service_role;

-- Personal publishing previously changed lifecycle and membership in
-- separate requests. Bind the server's existing structural and readiness
-- review to the exact source, then publish and join in the same transaction.
create function public.personal_publication_stamp(p_actor uuid,p_course text)
returns text language sql stable security definer set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(
    private.platform_content(c.id),
    (select jsonb_agg(jsonb_build_array(k.id,k.status,k.current_revision_id) order by k.id)
      from public.knowledge_nodes k where k.id in (
        select l.node_id from public.curriculum_coverages l where l.course_id=c.id)),
    (select jsonb_agg(to_jsonb(r) order by r.node_id,r.id)
      from public.course_assessment_readiness(c.id) r)
  )::text,'UTF8')),'hex')
  from public.courses c where c.id=p_course and c.course_type='personal'
    and c.owner_user_id=p_actor and not c.class_scoped
$$;

create function public.publish_personal_and_join(
  p_actor uuid,p_course text,p_revision text,p_lifecycle text,p_stamp text,p_gaps_reviewed boolean
) returns void language plpgsql security definer set search_path='' as $$
declare c public.courses; required_count integer; gaps boolean; first_publication boolean;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('artifact-practice-bindings',0));
  select * into c from public.courses where id=p_course and course_type='personal'
    and owner_user_id=p_actor and not class_scoped for update;
  if not found then raise insufficient_privilege; end if;
  if p_revision is distinct from c.revision or p_lifecycle is distinct from c.lifecycle or p_stamp is null
    then raise serialization_failure; end if;
  perform from public.knowledge_nodes k where k.id in (
    select l.node_id from public.curriculum_coverages l where l.course_id=c.id
  ) order by k.id for share;
  if public.personal_publication_stamp(p_actor,p_course) is distinct from p_stamp then
    raise serialization_failure;
  end if;
  select count(*),bool_or(not r.teaching or (not r.independent_check and jsonb_array_length(r.work)=0))
    into required_count,gaps from public.course_assessment_readiness(c.id) r;
  if required_count=0 or (gaps and p_gaps_reviewed is not true)
    or not exists(select from public.course_target_knowledge where course_id=c.id)
    or exists(select from public.course_target_knowledge t where t.course_id=c.id and not exists(
      select from public.curriculum_coverages cv where cv.course_id=c.id and cv.node_id=t.knowledge_id))
    or exists(select from public.curriculum_coverages cv where cv.course_id=c.id and not exists(
      select from public.knowledge_nodes k where k.id=cv.node_id and k.status='active'))
    then raise exception 'personal_publication_changed' using errcode='PT409'; end if;
  -- A publication receipt never overrides a later choice to leave. The
  -- course lock serializes this check with explicit joins and withdrawals.
  if c.lifecycle='published' then return; end if;
  -- An inactive membership is still the owner's explicit choice. Also
  -- preserve prior reading or submission history if the membership is gone.
  first_publication:=c.lifecycle='draft' and not exists(
    select from public.user_course_states where user_id=p_actor and course_id=c.id
    union all select from public.material_reading_history where user_id=p_actor and course_id=c.id
    union all select from public.learning_attempts where user_id=p_actor and course_id=c.id
  );
  update public.courses set lifecycle='published',generation_status='ready',updated_at=now()
    where id=c.id;
  if first_publication then
    perform public.record_course_activity(p_actor,c.id,c.revision,'join',p_activity_version=>'none');
  end if;
end $$;
revoke all on function public.personal_publication_stamp(uuid,text),
  public.publish_personal_and_join(uuid,text,text,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.personal_publication_stamp(uuid,text),
  public.publish_personal_and_join(uuid,text,text,text,text,boolean) to service_role;

-- Reuse the publisher's one enrollment policy in its rollback-only preview.
-- Do not enroll an inactive learner on the strength of a lesson pointer.
create function private.keep_issued_course(p_course text,p_actor uuid)
returns void language plpgsql set search_path='' as $$
declare c public.courses;
begin
  select * into strict c from public.courses where id=p_course for update;
  if c.course_type='standard' and not c.class_scoped and c.lifecycle='published' then
    perform private.freeze_platform_edition(c.id,null,'[]',p_actor);
    insert into private.platform_enrollments
      select prev.user_id,c.id,c.revision from (
        select user_id from public.user_assignment_states where course_id=c.id
        union select user_id from public.learning_attempts where course_id=c.id
        union select user_id from public.user_course_states where course_id=c.id and is_active
        union select user_id from public.user_material_states where course_id=c.id
        union select x.user_id from public.user_micro_path_progress x join public.micro_learning_paths p on p.id=x.path_id
          where p.course_id=c.id and p.class_edition is false and not x.started_in_class
      ) prev on conflict do nothing;
  end if;
end $$;

-- A personal or older unpublished source may have no learner edition.
-- Compare only the originals supporting such rows. New unrelated materials
-- and course title changes do not require replaying any reading events.
create function private.unpinned_reading_source(p_course text)
returns jsonb language sql stable set search_path='' as $$
  with issued as materialized (
    select a.student_id,e.content from private.platform_enrollments a
      join private.platform_editions e using(course_id,revision)
    where a.course_id=p_course and e.content#>>'{courses,id}'=p_course
      and not exists(select from unnest(array['materials','material_segments','curriculum_lessons']) name
        where jsonb_typeof(e.content->name) is distinct from 'array')
      and e.content#>>'{courses,revision}'=a.revision
  ), linked_materials as (
    select distinct s.material_id from public.user_material_states s left join issued e on e.student_id=s.user_id
    where s.course_id=p_course and (
      not exists(select from jsonb_array_elements(e.content->'materials') m
        where m->>'course_id'=p_course and m->>'id'=s.material_id)
      or exists(select from jsonb_array_elements_text(s.viewed_segment_ids||s.completed_segment_ids||
          jsonb_build_array(s.recent_segment_id)) v
        where v is not null and not exists(select from jsonb_array_elements(e.content->'material_segments') t
          where t->>'course_id'=p_course and t->>'material_id'=s.material_id and t->>'id'=v)))
  ), linked_lessons as (
    select distinct s.recent_lesson_id from public.user_course_states s left join issued e on e.student_id=s.user_id
    where s.course_id=p_course and s.recent_lesson_id is not null
      and not exists(select from jsonb_array_elements(e.content->'curriculum_lessons') l
        where l->>'course_id'=p_course and l->>'id'=s.recent_lesson_id)
  )
  select jsonb_build_array(
    (select jsonb_agg(jsonb_build_array(m.id,m.material_type,m.storage_path,m.page_count,m.title,
        (select jsonb_agg(to_jsonb(s) order by s.id) from public.material_segments s
          where s.course_id=m.course_id and s.material_id=m.id)) order by m.id)
      from public.materials m join linked_materials r on r.material_id=m.id where m.course_id=p_course),
    (select jsonb_agg(jsonb_build_array(l.id,l.chapter_id) order by l.id)
      from public.curriculum_lessons l join linked_lessons r on r.recent_lesson_id=l.id where l.course_id=p_course)
  )
$$;
revoke all on function private.keep_issued_course(text,uuid),private.unpinned_reading_source(text)
  from public,anon,authenticated,service_role;

-- Preserve assignment, workflow and Micro handling exactly as installed.
-- Neither publication nor its preview rewrites membership or material facts.
do $$
declare
  publish text:=pg_get_functiondef('private.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure);
  preview text:=pg_get_functiondef('public.preview_course_assessment_readiness(text,integer)'::regprocedure);
  replace_runtime text:=pg_get_functiondef('public.publish_course_authoring_draft(text,integer)'::regprocedure);
  previous text:=$previous$    if c.lifecycle='published' then
      perform private.freeze_platform_edition(c.id,null,'[]',p_actor);
      insert into private.platform_enrollments
        select prev.user_id,c.id,c.revision from (
          select user_id from public.user_assignment_states where course_id=c.id
          union select user_id from public.learning_attempts where course_id=c.id
          union select user_id from public.user_course_states where course_id=c.id and is_active
          union select user_id from public.user_material_states where course_id=c.id
          union select x.user_id from public.user_micro_path_progress x join public.micro_learning_paths p on p.id=x.path_id
            where p.course_id=c.id and p.class_edition is false and not x.started_in_class
        ) prev on conflict do nothing;
    end if;$previous$;
  check_call text:='    perform public.publish_course_authoring_draft(p_course,p_revision);';
  first_marker text;last_marker text;first_pos int;last_pos int;replacement text;
begin
  if strpos(publish,previous)=0 or strpos(preview,check_call)=0 then raise exception 'Unexpected issue/preview contract'; end if;
  execute replace(publish,previous,'    perform private.keep_issued_course(c.id,p_actor);');
  execute replace(preview,check_call,$prepare$    perform private.keep_issued_course(d.course_id,d.author_user_id)
      from public.course_authoring_drafts d join public.courses c on c.id=d.course_id
      where d.course_id=p_course and d.revision=p_revision and d.payload->'platformPointVersion'='1'::jsonb
        and d.author_user_id=c.author_user_id and c.course_type='standard' and not c.class_scoped
        and c.lifecycle='published' and (exists(select from public.user_material_states where course_id=p_course)
          or exists(select from public.user_course_states where course_id=p_course and recent_lesson_id is not null));
$prepare$||check_call);
  for first_marker,last_marker,replacement in values
    ('saved_course_states jsonb;', 'saved_assignment_states jsonb;', 'original_reading jsonb; '),
    ('saved_material_states jsonb;', 'saved_path_progress jsonb;', ''),
    ('  select coalesce(jsonb_agg(to_jsonb(state)), ''[]''::jsonb) into saved_course_states',
     '  select coalesce(jsonb_agg(to_jsonb(state)), ''[]''::jsonb) into saved_assignment_states',
     E'  perform from public.courses where id=p_course_id for update;\n  original_reading:=private.unpinned_reading_source(p_course_id);\n'),
    ('  select coalesce(jsonb_agg(to_jsonb(state)), ''[]''::jsonb) into saved_material_states',
     '  select coalesce(jsonb_agg(jsonb_build_object(''mapping''', ''),
    ('  update user_course_states set recent_lesson_id = null', '  -- V2 workflows', ''),
    ('  update user_course_states state set recent_lesson_id=', '  insert into user_assignment_states(',
     $check$  if original_reading is distinct from private.unpinned_reading_source(p_course_id) then
    raise exception 'reading_source_required' using errcode='PT409';
  end if;
$check$),
    ('  insert into user_material_states(', '  if coalesce((draft_payload #>> ''{state,microPathsEdited}'')', '')
  loop
    first_pos:=strpos(replace_runtime,first_marker);
    last_pos:=strpos(replace_runtime,last_marker);
    if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected publication step: %',first_marker; end if;
    replace_runtime:=overlay(replace_runtime placing replacement from first_pos for last_pos-first_pos);
  end loop;
  execute replace_runtime;
end $$;
notify pgrst,'reload schema';
