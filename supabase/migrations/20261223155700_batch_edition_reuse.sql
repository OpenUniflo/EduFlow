-- Run the same recursive rights resolver once per edition. Row-by-row
-- recursion exceeded the database timeout for a 1,001-point class.
create function public.check_edition_reuse(p_course text,p_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  pins jsonb;
  expected integer;
begin
  select author_user_id into strict actor from public.courses where id=p_course;
  select jsonb_agg(jsonb_build_object('node_id',node_id,'revision_id',id)),count(*)
    into pins,expected from (
      select distinct v.node_id,v.id
      from public.class_course_point_positions p
      join public.knowledge_node_revisions v on v.id=p.node_revision_id
      where p.course_id=p_course and p.revision=p_revision
    ) issued;
  if expected=0 or expected<>(select count(*) from public.reusable_point_revisions(actor,pins,'class'))
    then raise insufficient_privilege; end if;
end $$;
revoke all on function public.check_edition_reuse(text,integer) from public,anon,authenticated;
grant execute on function public.check_edition_reuse(text,integer) to service_role;

drop trigger verify_class_copy_release on public.class_course_point_positions;
create or replace function private.check_class_copy_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.check_edition_reuse(course_id,revision)
    from (select distinct course_id,revision from inserted_points) affected;
  return null;
end $$;
create trigger verify_class_copy_release after insert on public.class_course_point_positions
referencing new table as inserted_points for each statement execute function private.check_class_copy_release();

CREATE OR REPLACE FUNCTION public.pin_class_point_reference()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  point jsonb;
  original public.knowledge_node_revisions;
  source_id text;
  requested text;
  shared boolean;
begin
  select ch->'nodes'->(new.position-1) into strict point
  from public.class_course_editions e, jsonb_array_elements(e.course_map->'chapters') ch
  where e.course_id=new.course_id and e.revision=new.revision and ch->>'id'=new.chapter_id;
  source_id:=point->>'id';
  requested:=point->>'revisionId';
  select scope='global' into strict shared from public.knowledge_nodes where id=source_id and status='active';
  if not shared and requested is null then
    return new;
  end if;
  -- Check the whole issued set, including the copy ancestry, after pinning.
  select * into original from public.knowledge_node_revisions where id=requested and node_id=source_id;
  if not found or point->>'title' is distinct from original.title or (point->>'content') is null or
     (original.description<>'' and point->>'content'<>original.description and
      not starts_with(point->>'content',original.description||E'\n\n')) then
    raise invalid_parameter_value;
  end if;
  new.node_revision_id:=requested;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.publish_class_course(p_actor uuid, p_class uuid, p_course text, p_revision integer, p_map jsonb, p_tasks jsonb, p_mode text, p_expected_members uuid[], p_request uuid, p_expected jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  frozen jsonb;
  prior_count int;
begin
  if p_mode is null or p_mode not in ('update','new-round','reissue') or
     p_request is null or jsonb_typeof(p_tasks) is distinct from 'array' or
     jsonb_typeof(p_map->'chapters') is distinct from 'array' or
     jsonb_typeof(p_expected) is distinct from 'object' then raise invalid_parameter_value; end if;
  if not exists(select 1 from public.profiles where id=p_actor and role in ('teacher','admin')) then
    raise insufficient_privilege;
  end if;
  if not exists(
    select 1 from jsonb_array_elements(p_map->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd
    where btrim(coalesce(nd->>'content','')) <> '' or nd ? 'revisionId' or exists(select from jsonb_array_elements(p_map->'courseMicro') activity
      where activity->>'pointId'=nd->>'id' and activity ? 'draftId')
      or exists(select 1 from jsonb_array_elements(nd->'tasks') t
        join jsonb_array_elements(p_tasks) issued on issued->>'id'=t->>'id')
  ) then raise invalid_parameter_value; end if;

  -- Locks teacher, roster, course and draft, verifies expected rounds and inserts
  -- the frozen edition. An empty task array issues no assignment or fake round.
  perform public.publish_selected_class_tasks(p_actor,p_class,p_course,p_revision,
    p_map,p_tasks,p_mode,p_expected_members,p_request,p_expected);
  select course_map into strict frozen from public.class_course_editions
    where course_id=p_course and revision=p_revision;
  if frozen is distinct from p_map then raise serialization_failure; end if;
  -- Reissue must check existing positions too, even on a no-op conflict.
  select count(*) into prior_count from public.class_course_point_positions
    where course_id=p_course and revision=p_revision;
  if prior_count>0 then
    perform public.check_edition_reuse(p_course,p_revision);
  end if;

  -- Lock and verify all points, including repeated positions, before writing.
  -- The row triggers still validate frozen text, original pins and activity.
  with ids as materialized (
    select ch->>'id' chapter_id,nd.ordinality pos,nd.value point
    from jsonb_array_elements(frozen->'chapters') ch,
      jsonb_array_elements(ch->'nodes') with ordinality nd
  ), locked as materialized (
    select i.chapter_id,i.pos,n.current_revision_id
    from ids i join public.knowledge_nodes n on n.id=i.point->>'id'
    join public.knowledge_node_revisions v on v.id=n.current_revision_id and v.node_id=n.id
    where n.status='active' and (n.scope='global' or (n.scope='user' and n.owner_id=p_actor::text
      and (i.point ? 'revisionId' or n.provenance @> jsonb_build_array(jsonb_build_object('source','class-course','courseId',p_course)))))
    order by n.id for share of n
  ), written as (
    insert into public.class_course_point_positions(course_id,revision,chapter_id,position,node_revision_id)
      select p_course,p_revision,chapter_id,pos,current_revision_id from locked on conflict do nothing returning 1
  )
  select (select count(*) from ids)-(select count(*) from locked) into prior_count;
  if prior_count<>0 then raise insufficient_privilege; end if;
  insert into public.class_course_access(class_id,student_id,course_id,revision)
    select p_class,m.student_id,p_course,p_revision from public.teaching_class_members m
      where m.class_id=p_class and m.student_id=any(p_expected_members)
    on conflict do nothing;
end $function$;
