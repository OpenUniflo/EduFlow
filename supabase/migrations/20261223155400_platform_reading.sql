-- A single observation window for an identical pinned text. The grant and
-- confirmation are separate per edition. No browser writes or mastery credit.
create table private.platform_readings (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references public.profiles(id) on delete cascade,
  course_id text not null, revision text not null, point_id text not null,
  revision_id text not null references public.knowledge_node_revisions(id),
  completed_at timestamptz,
  foreign key(course_id,revision) references private.platform_editions(course_id,revision),
  unique(student_id,course_id,revision,point_id)
);
alter table private.platform_readings enable row level security;
revoke all on private.platform_readings from public,anon,authenticated,service_role;

alter table private.class_reading_ticks alter column access_id drop not null,
  add column platform_id uuid references private.platform_readings(id) on delete cascade;
alter table private.class_reading_ticks add constraint one_scope check(num_nonnulls(access_id,platform_id)=1),
  add column scope_id uuid generated always as (coalesce(access_id,platform_id)) stored;
create index reading_tick_scope on private.class_reading_ticks(scope_id,revision_id,observed_at);

create function private.observe_reading(p_actor uuid,p_access uuid,p_platform uuid,p_revision text,p_seconds int,p_token uuid)
returns jsonb language plpgsql set search_path='' as $$
declare p_scope uuid:=coalesce(p_access,p_platform); previous timestamptz;
  observed_now timestamptz; next_token uuid; elapsed int;
begin
  if p_seconds not between 1 and 86400 then raise insufficient_privilege; end if;
  insert into private.class_reading_windows(student_id,revision_id) values(p_actor,p_revision)
    on conflict do nothing;
  perform 1 from private.class_reading_windows where student_id=p_actor and revision_id=p_revision for update;
  observed_now:=clock_timestamp();
  delete from private.class_reading_ticks where scope_id=p_scope and revision_id=p_revision
    and observed_at<observed_now-interval '15 seconds';
  delete from private.class_reading_ticks where scope_id=p_scope and revision_id=p_revision
    and token=p_token returning observed_at into previous;
  if previous<observed_now then
    update private.class_reading_windows set observed=observed+tstzmultirange(tstzrange(previous,observed_now,'[)'))
      where student_id=p_actor and revision_id=p_revision;
  end if;
  elapsed:=private.reading_seconds(p_actor,p_revision);
  if elapsed<p_seconds then
    if (select count(*) from private.class_reading_ticks where scope_id=p_scope and revision_id=p_revision)>=12
      then raise exception 'Too many reading sessions'; end if;
    insert into private.class_reading_ticks(access_id,platform_id,revision_id,observed_at)
      values(p_access,p_platform,p_revision,observed_now) returning token into next_token;
  end if;
  return jsonb_build_object('token',next_token,'elapsed',elapsed,'required',p_seconds);
end $$;
revoke all on function private.observe_reading(uuid,uuid,uuid,text,int,uuid) from public,anon,authenticated,service_role;

create or replace function public.observe_class_reading(p_actor uuid,p_access uuid,p_point text,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.class_course_access; req record;
begin
  select * into strict a from public.class_course_access where id=p_access and student_id=p_actor for share;
  select * into strict req from private.reading_requirement(a.course_id,a.revision,p_point);
  return private.observe_reading(p_actor,p_access,null,req.revision_id,req.seconds,p_token);
end $$;

create function public.platform_reading(p_actor uuid,p_course text,p_revision text,p_point text,p_token uuid,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare req record; item private.platform_readings;
begin
  perform from public.courses where id=p_course and lifecycle='published' and course_type='standard' and not class_scoped for share;
  if not found then raise insufficient_privilege; end if;
  select v.id,coalesce((nd->>'minimumReadingSeconds')::int,0) seconds into strict req
    from public.platform_course_editions(p_actor,array[p_course]) e
    cross join lateral jsonb_array_elements(e.course_map->'chapters') ch
    cross join lateral jsonb_array_elements(ch->'nodes') nd
    join public.knowledge_node_revisions v on v.id=nd->>'revisionId' and v.node_id=p_point
    where e.revision=p_revision and nd->>'id'=p_point and nd->'readingRequired'='true'::jsonb
      and btrim(nd->>'content')<>'' and nd->>'content'=v.description order by 2 desc limit 1;
  if req.seconds not between 0 and 86400 then raise insufficient_privilege; end if;
  insert into private.platform_enrollments values(p_actor,p_course,p_revision) on conflict do nothing;
  perform from private.platform_enrollments where student_id=p_actor and course_id=p_course and revision=p_revision for share;
  if not found then raise insufficient_privilege; end if;
  insert into private.platform_readings(student_id,course_id,revision,point_id,revision_id)
    values(p_actor,p_course,p_revision,p_point,req.id) on conflict do nothing;
  select * into strict item from private.platform_readings where student_id=p_actor and course_id=p_course
    and revision=p_revision and point_id=p_point and revision_id=req.id for update;
  if not p_confirm then
    return private.observe_reading(p_actor,null,item.id,req.id,req.seconds,p_token);
  end if;
  if private.reading_seconds(p_actor,req.id)<req.seconds then
    raise exception 'Reading duration not reached' using errcode='PT409'; end if;
  if item.completed_at is null then
    update private.platform_readings set completed_at=clock_timestamp() where id=item.id returning completed_at into item.completed_at;
    insert into public.user_course_states(user_id,course_id,is_active,updated_at) values(p_actor,p_course,true,item.completed_at)
      on conflict(user_id,course_id) do update set is_active=true,updated_at=excluded.updated_at;
  end if;
  return jsonb_build_object('completedAt',item.completed_at);
end $$;

create function public.platform_reading_results(p_actor uuid,p_course text)
returns table(course_id text,revision text,point_id text,completed_at timestamptz)
language sql stable security definer set search_path='' as $$
  select r.course_id,r.revision,r.point_id,r.completed_at from private.platform_readings r
    join private.platform_enrollments a using(student_id,course_id,revision)
    join public.courses c on c.id=r.course_id and c.lifecycle='published' and not c.class_scoped
    where r.student_id=p_actor and r.completed_at is not null and (p_course is null or r.course_id=p_course)
$$;
revoke all on function public.platform_reading(uuid,text,text,text,uuid,boolean),public.platform_reading_results(uuid,text)
 from public,anon,authenticated;
grant execute on function public.platform_reading(uuid,text,text,text,uuid,boolean),public.platform_reading_results(uuid,text)
 to service_role;
notify pgrst,'reload schema';
