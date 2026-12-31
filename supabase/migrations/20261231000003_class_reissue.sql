-- Historical deliveries and submissions survive a membership change. A new
-- edition grant must not implicitly reactivate every old task on that edition.
alter table public.class_task_deliveries add column active boolean not null default true;
update public.class_task_deliveries d set active=false
where not exists(select from public.visible_class_deliveries v where v.id=d.id);

create function private.end_class_deliveries() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.class_task_deliveries d set active=false from public.class_task_releases r
    where d.release_id=r.id and d.student_id=old.student_id and r.class_id=old.class_id and d.active
      and (tg_table_name='teaching_class_members' or
        (r.course_id=to_jsonb(old)->>'course_id' and r.draft_revision=(to_jsonb(old)->>'revision')::integer));
  return old;
end $$;
revoke all on function private.end_class_deliveries from public,anon,authenticated,service_role;
create trigger exit_class_deliveries before delete on public.teaching_class_members
  for each row execute function private.end_class_deliveries();
create trigger expire_class_deliveries before delete on public.class_course_access
  for each row execute function private.end_class_deliveries();

create or replace view public.visible_class_deliveries with(security_invoker=true) as
select d.id,d.release_id,d.round_id,d.student_id,d.started_at,
  private.class_practice_peers(d.student_id,d.id,d.release_id) as issue_peers
from public.class_task_deliveries d
join public.class_task_releases r on r.id=d.release_id and r.round_id=d.round_id
join public.courses c on c.id=r.course_id and c.lifecycle<>'archived'
join public.teaching_class_members m on m.class_id=r.class_id and m.student_id=d.student_id
where d.active and (not exists(select from public.class_course_publications p
  where (p.class_id,p.course_id,p.revision)=(r.class_id,r.course_id,r.draft_revision))
or exists(select from public.class_course_access a where a.student_id=d.student_id and
  (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision)));

-- Carry the same delivery check into the existing independent write guards
-- and prerequisite bindings. Keep old issue rows available for audit.
do $guards$
declare body text;
begin
  body:=pg_get_functiondef('private.check_delivery_course()'::regprocedure);
  if strpos(body,'where d.id=delivery for share of c;')=0 then raise exception 'Unexpected delivery guard'; end if;
  execute replace(body,'where d.id=delivery for share of c;','where d.id=delivery and d.active for share of c;');
  body:=pg_get_functiondef('public.require_class_issue(uuid,uuid,uuid,jsonb,boolean)'::regprocedure);
  if strpos(body,'where (d.id,d.student_id,d.release_id)')=0 or
     strpos(body,'where (r.class_id,r.course_id,r.draft_revision,r.task_id,d.student_id)')=0
    then raise exception 'Unexpected practice guard'; end if;
  execute replace(replace(body,'where (d.id,d.student_id,d.release_id)','where d.active and (d.id,d.student_id,d.release_id)'),
    'where (r.class_id,r.course_id,r.draft_revision,r.task_id,d.student_id)',
    'where d.active and (r.class_id,r.course_id,r.draft_revision,r.task_id,d.student_id)');
  body:=pg_get_functiondef('private.bind_class_practice_issue(uuid,uuid,text,integer)'::regprocedure);
  if strpos(body,E'where d.student_id=p_student\n      and (r.class_id')=0 then raise exception 'Unexpected issue bindings'; end if;
  execute replace(body,E'where d.student_id=p_student\n      and (r.class_id',
    E'where d.active and d.student_id=p_student\n      and (r.class_id');
end $guards$;

-- Publication and targeted reissue share the only two writes. Both helpers
-- run with the caller's service privileges; neither accepts a learner role.
create function public.deliver_class_release(p_actor uuid,p_release uuid,p_students uuid[],p_add boolean,p_update boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare issued public.class_task_releases;
begin
  select r.* into issued from public.class_task_releases r
    join public.teaching_classes c on c.id=r.class_id and c.teacher_id=p_actor
    join public.courses t on t.id=r.course_id and t.author_user_id=p_actor and t.lifecycle<>'archived'
    where r.id=p_release;
  if not found or exists(select from unnest(p_students) s where not exists(
      select from public.teaching_class_members m where m.class_id=issued.class_id and m.student_id=s))
    then raise insufficient_privilege; end if;
  if p_add then
    insert into public.class_task_deliveries as d(release_id,round_id,student_id)
      select issued.id,issued.round_id,s from unnest(p_students) s
      on conflict(round_id,student_id) do update set active=true
        where not d.active and d.release_id=excluded.release_id;
  end if;
  if p_update then
    update public.class_task_deliveries d set release_id=issued.id,active=true
      where d.round_id=issued.round_id and d.started_at is null and d.student_id=any(p_students)
        and (d.active or p_add) and d.release_id<>issued.id;
  elsif exists(select from public.class_task_deliveries d where d.round_id=issued.round_id
      and d.student_id=any(p_students) and d.release_id<>issued.id) then
    -- A targeted historical issue cannot move an old delivery to another version.
    raise serialization_failure;
  end if;
end $$;
create function public.grant_class_edition(p_actor uuid,p_class uuid,p_course text,p_revision int,p_students uuid[])
returns void language sql security invoker set search_path='' as $$
  insert into public.class_course_access(class_id,student_id,course_id,revision)
    select p_class,m.student_id,p_course,p_revision from public.teaching_class_members m
      join public.teaching_classes c on c.id=m.class_id and c.teacher_id=p_actor
      join public.courses t on t.id=p_course and t.author_user_id=p_actor and t.lifecycle<>'archived'
      where m.class_id=p_class and m.student_id=any(p_students)
    on conflict do nothing
$$;
revoke all on function public.deliver_class_release,public.grant_class_edition from public,anon,authenticated;
grant execute on function public.deliver_class_release,public.grant_class_edition to service_role;

-- Retain every existing draft lock, scope check, frozen position, completion
-- term and finalization step in the deployed publication commands.
do $share$
declare
  body text;
  delivery constant text:=$delivery$  if previous.id is null or p_mode in ('new-round','reissue') then
   insert into public.class_task_deliveries(release_id,round_id,student_id)
    select release_id,round_id,s from unnest(roster) s on conflict do nothing;
  end if;
  update public.class_task_deliveries d set release_id=publish_class_tasks.release_id
   where d.round_id=publish_class_tasks.round_id and d.started_at is null and d.student_id=any(roster);$delivery$;
  access_write constant text:=$access$  insert into public.class_course_access(class_id,student_id,course_id,revision)
    select p_class,m.student_id,p_course,p_revision from public.teaching_class_members m
      where m.class_id=p_class and m.student_id=any(p_expected_members)
    on conflict do nothing;$access$;
begin
  body:=pg_get_functiondef('public.publish_class_tasks(uuid,uuid,text,integer,jsonb,jsonb,text,uuid[],uuid)'::regprocedure);
  if strpos(body,delivery)=0 then raise exception 'Unexpected task publication'; end if;
  execute replace(body,delivery,$call$  perform public.deliver_class_release(p_actor,release_id,roster,
    previous.id is null or p_mode in ('new-round','reissue'),true);$call$);
  body:=pg_get_functiondef('public.publish_class_course(uuid,uuid,text,integer,jsonb,jsonb,text,uuid[],uuid,jsonb)'::regprocedure);
  if strpos(body,access_write)=0 then raise exception 'Unexpected edition publication'; end if;
  execute replace(body,access_write,'  perform public.grant_class_edition(p_actor,p_class,p_course,p_revision,p_expected_members);');
end $share$;

-- A historical edition comes from this class, not the mutable authoring draft.
-- A legacy task-only edition can never become a whole-course grant. An archive
-- tombstone with no published positions is not evidence of publication.
create function public.class_reissue_options(p_actor uuid,p_class uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  with editions as (
    select p.course_id,p.revision,true as full_course from public.class_course_publications p
      where p.class_id=p_class and exists(select from public.class_course_point_positions pos
        where (pos.course_id,pos.revision)=(p.course_id,p.revision))
    union
    select r.course_id,r.draft_revision,false from public.class_task_releases r
      where r.class_id=p_class and not exists(select from public.class_course_publications p
        where (p.class_id,p.course_id,p.revision)=(p_class,r.course_id,r.draft_revision))
  ), issued as (
    select distinct on (r.course_id,r.draft_revision,r.task_id) r.course_id,r.draft_revision,r.task_id,
      r.id,r.requirements->>'title' title,r.round_id,q.ordinal
      from public.class_task_releases r join public.class_task_rounds q
        using(class_id,course_id,task_id,round_id)
      where r.class_id=p_class order by r.course_id,r.draft_revision,r.task_id,q.ordinal desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'courseId',e.course_id,'revision',e.revision,'title',m.course_map->>'title','fullCourse',e.full_course,
    'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',r.task_id,'title',r.title,
      'roundId',r.round_id,'roundNumber',r.ordinal,'releaseId',r.id) order by r.task_id)
      from issued r where (r.course_id,r.draft_revision)=(e.course_id,e.revision)),'[]')
    ) order by e.course_id,e.revision desc),'[]')
    from editions e join public.class_course_editions m using(course_id,revision)
    join public.course_authoring_scope(p_actor,null) a on a.course_id=e.course_id
    where a.author_user_id=p_actor and a.lifecycle<>'archived'
      and exists(select from public.teaching_classes where id=p_class and teacher_id=p_actor)
$$;

-- Preserve the reviewed request on network retries, including after a later
-- withdrawal. Reusing a request for different recipients or tasks is a conflict.
create table private.class_reissue_requests(
  class_id uuid not null references public.teaching_classes(id) on delete cascade,
  request_id uuid not null,
  selection jsonb not null,
  primary key(class_id,request_id)
);
alter table private.class_reissue_requests enable row level security;
revoke all on private.class_reissue_requests from public,anon,authenticated,service_role;

create function public.reissue_class_publication(p_actor uuid,p_class uuid,p_course text,p_revision integer,
 p_expected_members uuid[],p_recipients uuid[],p_full_course boolean,p_expected jsonb,p_request uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  roster uuid[];
  recipients uuid[];
  edition jsonb;
  selection_key jsonb;
  issued jsonb;
  current_draft integer;
begin
  perform from public.teaching_classes where id=p_class and teacher_id=p_actor for update;
  if not found then raise insufficient_privilege; end if;
  select d.revision into current_draft from public.course_authoring_drafts d where d.course_id=p_course;
  perform public.lock_class_publication_draft(p_actor,p_class,p_course,current_draft);
  if p_request is null or p_full_course is null or jsonb_typeof(p_expected) is distinct from 'object'
    or (not p_full_course and p_expected='{}') then raise invalid_parameter_value; end if;
  roster:=array(select m.student_id from public.teaching_class_members m where m.class_id=p_class order by m.student_id);
  if roster is distinct from array(select distinct s from unnest(p_expected_members) s order by s)
    then raise serialization_failure; end if;
  recipients:=array(select distinct s from unnest(p_recipients) s order by s);
  if cardinality(recipients)=0 or not recipients <@ roster then raise insufficient_privilege; end if;
  selection_key:=jsonb_build_array(p_actor,p_course,p_revision,recipients,p_full_course,p_expected);
  insert into private.class_reissue_requests values(p_class,p_request,selection_key) on conflict do nothing;
  if not found then
    if exists(select from private.class_reissue_requests where class_id=p_class and request_id=p_request
      and selection=selection_key) then return; end if;
    raise serialization_failure;
  end if;
  select value into edition from jsonb_array_elements(public.class_reissue_options(p_actor,p_class))
    where value->>'courseId'=p_course and (value->>'revision')::integer=p_revision
      and (value->>'fullCourse')::boolean=p_full_course;
  if not found or exists(select from jsonb_each_text(p_expected) x where not exists(
      select from jsonb_array_elements(edition->'tasks') t where t->>'id'=x.key and t->>'roundId'=x.value))
    then raise serialization_failure; end if;
  for issued in select value from jsonb_array_elements(edition->'tasks') where p_expected ? (value->>'id') loop
    perform public.deliver_class_release(p_actor,(issued->>'releaseId')::uuid,recipients,true,false);
  end loop;
  perform public.finish_class_practice_issues(p_actor,p_class,p_course,p_revision);
  if p_full_course then perform public.grant_class_edition(p_actor,p_class,p_course,p_revision,recipients); end if;
end $$;
revoke all on function public.class_reissue_options,public.reissue_class_publication from public,anon,authenticated;
grant execute on function public.class_reissue_options,public.reissue_class_publication to service_role;
notify pgrst,'reload schema';
