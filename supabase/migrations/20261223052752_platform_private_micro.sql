-- A published platform course may also issue a private copy to a class.
-- Public curriculum visibility must never imply access to that edition.
alter policy micro_learning_paths_anon_public_read on public.micro_learning_paths
  using (not class_edition and status='published' and exists(
    select from public.knowledge_nodes n where n.id=knowledge_id and n.scope='global' and n.status='active')
    and (course_id is null or public.can_read_course(course_id)));
alter policy micro_learning_paths_authenticated_read on public.micro_learning_paths
  using (status='published' and (course_id is null or public.can_read_course(course_id))
    and (not class_edition or exists(select from public.courses c where c.id=course_id and c.author_user_id=auth.uid())));

create or replace function private.class_micro_access(p_student uuid,p_course text,p_path text,p_node text,p_access uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select from public.class_course_access a
    join public.teaching_class_members m on (m.class_id,m.student_id)=(a.class_id,a.student_id)
    join public.courses c on c.id=a.course_id and c.lifecycle<>'archived'
    join private.issued_micro_step_status s on (s.course_id,s.revision)=(a.course_id,a.revision)
    join public.micro_learning_paths p on p.id=s.path_id and p.class_edition
    where a.student_id=p_student and a.course_id=p_course and s.source_course_id=p_course
      and s.path_id=p_path and s.node_id=p_node and (p_access is null or a.id=p_access)
    group by a.id having bool_and(s.available)
  )
$$;

-- Both readers compare the frozen version, content and assessment rules.
create or replace view private.issued_micro_step_status as
  select f.*, coalesce(p.status='published' and p.mode='learn' and (
      (f.source_course_id is null and p.scope='global' and p.course_id is null)
      or (p.scope='course' and p.course_id=f.source_course_id and ((not p.class_edition and not c.class_scoped and c.lifecycle='published') or (p.class_edition and c.lifecycle<>'archived'))))
       and p.knowledge_id=f.node_id and p.revision=f.path_revision
      and v.content_digest=f.content_digest and v.rule_digest=f.rule_digest,false) as available
  from private.class_micro_steps f
  join public.knowledge_nodes n on n.id=f.node_id and (n.scope='global' or (n.scope='user' and f.source_course_id=f.course_id)) and n.status='active'
  left join public.courses c on c.id=f.source_course_id
  left join public.micro_learning_paths p on p.id=f.path_id
  left join private.micro_step_versions v on v.path_id=f.path_id and v.unit_id=f.unit_id and v.step_id=f.step_id;

do $$
declare src text; fn text;
begin
  -- A public authoring payload must never set the internal issue marker.
  src:=pg_get_functiondef('public.publish_course_authoring_draft(text,integer)'::regprocedure);
  src:=replace(src,'private.publish_micro_edits(p_course_id,draft_payload->''state'')',
    'private.publish_micro_edits(p_course_id,(draft_payload->''state'')-''issuedRevision'')');
  if strpos(src,'-''issuedRevision''')=0 then raise exception 'Unexpected platform publisher'; end if;
  execute src;

  src:=pg_get_functiondef('private.publish_micro_edits(text,jsonb)'::regprocedure);
  src:=replace(src,'prior.course_id is distinct from p_course or prior.status=',
    'prior.class_edition or prior.course_id is distinct from p_course or prior.status=');
  if strpos(src,'prior.class_edition')=0 then raise exception 'Unexpected prior Micro guard'; end if;
  src:=replace(src,'join public.courses c on c.id=cp.course_id and c.class_scoped',
    'join public.courses c on c.id=cp.course_id and c.course_type=''standard''');
  src:=replace(src,'1,exists(select from public.courses where id=p_course and class_scoped)',
    '1,(draft ? ''issuedRevision'' or exists(select from public.courses where id=p_course and class_scoped))');
  if strpos(src,'draft ? ''issuedRevision''')=0 or strpos(src,'cp.course_id and c.course_type')=0
    then raise exception 'Unexpected Micro writer'; end if;
  execute src;

  src:=pg_get_functiondef('private.pin_class_micro_steps()'::regprocedure);
  src:=replace(src,'if exists(select from public.courses where id=new.course_id and class_scoped) then',
    $inner$if exists(select from public.courses c join public.knowledge_nodes n on n.id=source_node
        where c.id=new.course_id and (c.class_scoped or (n.scope='user' and n.owner_id=c.author_user_id::text))) then$inner$);
  src:=replace(src,'n.scope=''user'' and c.class_scoped and n.owner_id','n.scope=''user'' and p.class_edition and n.owner_id');
  src:=replace(src,'(c.class_scoped and p.class_edition and c.lifecycle',
    '((c.class_scoped or n.scope=''user'') and p.class_edition and c.lifecycle');
  if strpos(src,'n.id=source_node')=0 or strpos(src,'p.class_edition and n.owner_id')=0
    or strpos(src,'c.class_scoped or n.scope')=0 then raise exception 'Unexpected Micro pin'; end if;
  execute src;

  src:=pg_get_functiondef('public.assert_micro_context(uuid,text,text,uuid,text[],text)'::regprocedure);
  src:=replace(src,'where id=p_course and class_scoped) then',
    'where id=p_course and class_scoped) or exists(select from public.micro_learning_paths where id=p_path and class_edition) then');
  if strpos(src,'id=p_path and class_edition')=0 then raise exception 'Unexpected Micro guard'; end if;
  execute src;
  foreach fn in array array['start_micro_for_route_v2','record_micro_step_attempt_v2'] loop
    select pg_get_functiondef(oid) into strict src from pg_proc where pronamespace='public'::regnamespace and proname=fn;
    src:=replace(src,'(c.class_scoped and c.lifecycle<>''archived'')','((c.class_scoped or p.class_edition) and c.lifecycle<>''archived'')');
    src:=replace(src,'if effective_course is not null and not exists(select from public.courses where id=effective_course and class_scoped)',
      'if effective_course is not null and not p.class_edition and not exists(select from public.courses where id=effective_course and class_scoped)');
    if strpos(src,'not p.class_edition')=0 then raise exception 'Unexpected Micro activation'; end if;
    execute src;
  end loop;
end $$;
notify pgrst,'reload schema';
