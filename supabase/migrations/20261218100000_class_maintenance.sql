-- Only the authenticated API validates pinned sources, additions and copies.
-- Both authoring paths use the server client. Retain RLS-protected reads.
revoke insert,update,delete,truncate,trigger,references on public.course_authoring_drafts from anon,authenticated;

create or replace function public.can_read_course(p_course_id text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.courses c where c.id=p_course_id and (
   c.class_scoped and c.author_user_id=(select auth.uid()) and exists(
     select from public.profiles p where p.id=(select auth.uid()) and p.role in ('teacher','admin')) or
   not c.class_scoped and (
    c.course_type='standard' and c.lifecycle='published' or
    c.course_type='personal' and c.owner_user_id=(select auth.uid()) or
    c.course_type='standard' and exists(select from public.profiles p where p.id=(select auth.uid()) and p.role in ('teacher','admin'))
  )))
$$;
create policy active_class_point_author on public.knowledge_nodes as restrictive for select to authenticated
 using (scope<>'user' or not (provenance @> '[{"source":"class-course"}]'::jsonb)
   or exists(select from public.profiles p where p.id=(select auth.uid()) and p.role in ('teacher','admin')));

-- Institutional maintenance only. This audit is not exposed through PostgREST.
-- Class membership, grading authority and the personal workflow library never
-- move with a draft. An archived course needs explicit publication afterwards.
create table private.class_maintenance_log (
  id uuid primary key default gen_random_uuid(),
  course_id text not null,
  previous_author uuid not null,
  successor uuid,
  action text not null check(action in ('suspend','transfer')),
  snapshot jsonb not null,
  approved_by text not null default session_user,
  recorded_at timestamptz not null default clock_timestamp()
);
revoke all on private.class_maintenance_log from public,anon,authenticated,service_role;

create function private.freeze_departing_teacher() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  with frozen as (
    update public.courses set lifecycle='archived',updated_at=clock_timestamp()
      where class_scoped and author_user_id=new.id and lifecycle<>'archived'
      returning id,revision
  )
  insert into private.class_maintenance_log(course_id,previous_author,action,snapshot)
    select id,new.id,'suspend',jsonb_build_object('revision',revision) from frozen;
  return new;
end $$;
revoke all on function private.freeze_departing_teacher() from public,anon,authenticated,service_role;
create trigger freeze_departing_teacher after update of role on public.profiles
  for each row when(old.role in ('teacher','admin') and new.role not in ('teacher','admin'))
  execute function private.freeze_departing_teacher();

-- Preview is deliberately limited to one archived class course. Only exclusively
-- course-owned graph identities are transferable. Private teaching packs and
-- externally stored material require an independent rights review.
create function private.class_transfer_preview(p_course text,p_successor uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  c public.courses;
  draft public.course_authoring_drafts;
  points jsonb;
  origin jsonb:=jsonb_build_array(jsonb_build_object('source','class-course','courseId',p_course));
begin
  select * into c from public.courses where id=p_course and class_scoped and lifecycle='archived';
  if not found or c.author_user_id=p_successor or not exists(
    select from public.profiles where id=p_successor and role in ('teacher','admin'))
    then raise insufficient_privilege; end if;
  select * into draft from public.course_authoring_drafts where course_id=p_course;
  if not found or draft.author_user_id<>c.author_user_id then raise insufficient_privilege; end if;
  if exists(select from public.knowledge_nodes n where n.provenance @> origin and
    (n.scope<>'user' or n.owner_id is distinct from c.author_user_id::text or n.provenance<>origin))
    then raise exception 'Manual point ownership review required'; end if;
  select coalesce(jsonb_agg(jsonb_build_array(n.id,n.current_revision_id) order by n.id),'[]')
    into points from public.knowledge_nodes n where n.provenance=origin;
  return jsonb_build_object('course',p_course,'from',c.author_user_id,'to',p_successor,
    'revision',draft.revision,'pointCount',jsonb_array_length(points),
    'reviewResources',draft.payload::text like '%teach:%' or exists(
      select from public.materials m where m.course_id=p_course and m.storage_path is not null),
    'digest',encode(sha256(convert_to(jsonb_build_array(points,draft.payload,c.revision,c.title)::text,'UTF8')),'hex'));
end $$;
revoke all on function private.class_transfer_preview(text,uuid) from public,anon,authenticated,service_role;

create function private.confirm_class_transfer(p_preview jsonb,p_confirm boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare
  course text:=p_preview->>'course';
  successor uuid:=(p_preview->>'to')::uuid;
  prior uuid:=(p_preview->>'from')::uuid;
  origin jsonb:=jsonb_build_array(jsonb_build_object('source','class-course','courseId',course));
begin
  if p_confirm is not true then raise insufficient_privilege; end if;
  perform 1 from public.profiles where id in (prior,successor) order by id for update;
  perform 1 from public.courses where id=course for update;
  perform 1 from public.course_authoring_drafts where course_id=course for update;
  perform 1 from public.knowledge_nodes where provenance @> origin order by id for update;
  perform 1 from public.materials where course_id=course for update;
  if private.class_transfer_preview(course,successor) is distinct from p_preview then raise serialization_failure; end if;
  if p_preview->'reviewResources' is distinct from 'false'::jsonb then raise insufficient_privilege; end if;
  insert into private.class_maintenance_log(course_id,previous_author,successor,action,snapshot)
    values(course,prior,successor,'transfer',p_preview);
  update public.knowledge_nodes set owner_id=successor::text where provenance=origin;
  update public.course_authoring_drafts set author_user_id=successor,revision=revision+1,updated_at=clock_timestamp()
    where course_id=course;
  update public.courses set author_user_id=successor,updated_at=clock_timestamp() where id=course;
end $$;
revoke all on function private.confirm_class_transfer(jsonb,boolean) from public,anon,authenticated,service_role;
