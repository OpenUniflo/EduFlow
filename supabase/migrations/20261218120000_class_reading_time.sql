-- Only server-clock intervals with two consecutive observations count.
-- The stable pinned revision allows a higher duration to reuse earlier time
-- without transferring evidence to changed text, another point or a copy.
create table private.class_reading_windows (
  student_id uuid references public.profiles(id) on delete cascade,
  revision_id text references public.knowledge_node_revisions(id),
  observed tstzmultirange not null default '{}',
  primary key(student_id,revision_id)
);
create table private.class_reading_ticks (
  access_id uuid references public.class_course_access(id) on delete cascade,
  revision_id text references public.knowledge_node_revisions(id),
  token uuid primary key default gen_random_uuid(),
  observed_at timestamptz not null
);
create index class_reading_tick_scope on private.class_reading_ticks(access_id,revision_id,observed_at);
revoke all on private.class_reading_windows,private.class_reading_ticks from public,anon,authenticated,service_role;

create function private.reading_requirement(p_course text,p_revision int,p_point text)
returns table(revision_id text,seconds int) language sql stable set search_path='' as $$
  select v.id,coalesce((nd->>'minimumReadingSeconds')::int,0)
  from public.class_course_editions e
  join public.class_course_point_positions p using(course_id,revision)
  join public.knowledge_node_revisions v on v.id=p.node_revision_id
  cross join lateral jsonb_array_elements(e.course_map->'chapters') ch
  cross join lateral (select ch->'nodes'->(p.position-1) as nd) pos
  where (e.course_id,e.revision)=(p_course,p_revision)
    and ch->>'id'=p.chapter_id and v.node_id=p_point and nd->>'id'=p_point
    and not nd ? 'revisionId' and nd->'readingRequired'='true'::jsonb
    and btrim(nd->>'content')<>'' and nd->>'content'=v.description
  order by 2 desc limit 1
$$;
create function private.reading_seconds(p_actor uuid,p_revision text)
returns int language sql stable set search_path='' as $$
  select coalesce(floor(sum(extract(epoch from upper(span)-lower(span)))),0)::int
    from private.class_reading_windows w cross join lateral unnest(w.observed) span
    where w.student_id=p_actor and w.revision_id=p_revision
$$;
revoke all on function private.reading_requirement(text,int,text),private.reading_seconds(uuid,text)
  from public,anon,authenticated,service_role;

create function public.observe_class_reading(p_actor uuid,p_access uuid,p_point text,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  a public.class_course_access;
  req record;
  previous timestamptz;
  observed_now timestamptz;
  next_token uuid;
  elapsed int;
begin
  select * into a from public.class_course_access where id=p_access and student_id=p_actor for share;
  if not found then raise insufficient_privilege; end if;
  select * into req from private.reading_requirement(a.course_id,a.revision,p_point);
  if not found or req.seconds not between 1 and 86400 then raise insufficient_privilege; end if;
  insert into private.class_reading_windows(student_id,revision_id) values(p_actor,req.revision_id)
    on conflict do nothing;
  perform 1 from private.class_reading_windows where student_id=p_actor and revision_id=req.revision_id for update;
  observed_now:=clock_timestamp();
  delete from private.class_reading_ticks where access_id=p_access and revision_id=req.revision_id
    and observed_at<observed_now-interval '15 seconds';
  delete from private.class_reading_ticks where access_id=p_access and revision_id=req.revision_id
    and token=p_token returning observed_at into previous;
  if previous<observed_now then
    update private.class_reading_windows set observed=observed+tstzmultirange(tstzrange(previous,observed_now,'[)'))
      where student_id=p_actor and revision_id=req.revision_id;
  end if;
  elapsed:=private.reading_seconds(p_actor,req.revision_id);
  if elapsed<req.seconds then
    if (select count(*) from private.class_reading_ticks where access_id=p_access and revision_id=req.revision_id)>=12
      then raise exception 'Too many reading sessions'; end if;
    insert into private.class_reading_ticks(access_id,revision_id,observed_at)
      values(p_access,req.revision_id,observed_now) returning token into next_token;
  end if;
  return jsonb_build_object('token',next_token,'elapsed',elapsed,'required',req.seconds);
end $$;
revoke all on function public.observe_class_reading(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.observe_class_reading(uuid,uuid,text,uuid) to service_role;

create function private.check_reading_time() returns trigger
language plpgsql security definer set search_path='' as $$
declare req record;
begin
  select * into req from private.reading_requirement(new.course_id,new.revision,new.node_id);
  if not found or req.seconds not between 0 and 86400 or
     (req.seconds>0 and private.reading_seconds(new.student_id,req.revision_id)<req.seconds)
    then raise exception 'Reading duration not reached' using errcode='PT409'; end if;
  return new;
end $$;
revoke all on function private.check_reading_time() from public,anon,authenticated,service_role;
create trigger verify_class_reading_time before insert on public.class_point_readings
  for each row execute function private.check_reading_time();
notify pgrst,'reload schema';
