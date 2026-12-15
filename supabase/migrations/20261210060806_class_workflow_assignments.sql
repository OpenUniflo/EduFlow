-- The directory is provisioned by the institution. A teacher can only search their assigned students.
create table public.teaching_student_directory (
  teacher_id uuid not null references public.profiles(id),
  student_id uuid not null references public.profiles(id),
  student_number text not null check (length(trim(student_number)) between 1 and 80),
  primary key (teacher_id,student_id), unique (teacher_id,student_number)
);
create table public.teaching_classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id),
  name text not null check(length(trim(name)) between 1 and 100),
  unique (teacher_id,name)
);
create table public.teaching_class_members (
  class_id uuid not null references public.teaching_classes(id),
  student_id uuid not null references public.profiles(id),
  primary key(class_id,student_id)
);
create table public.class_course_editions (
  course_id text not null references public.courses(id), revision int not null, course_map jsonb not null,
  primary key(course_id,revision)
);
create table public.class_task_releases (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.teaching_classes(id),
  course_id text not null references public.courses(id),
  task_id text not null, draft_revision integer not null,
  round_id uuid not null, requirements jsonb not null, published_at timestamptz not null default now(),
  constraint class_task_version unique(class_id,course_id,task_id,round_id,draft_revision)
);
create table public.class_task_deliveries (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.class_task_releases(id),
  round_id uuid not null, student_id uuid not null references public.profiles(id),
  started_at timestamptz, unique(round_id,student_id)
);
create table public.class_task_submissions (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.class_task_deliveries(id),
  request_id uuid not null, created_at timestamptz not null default now(),
  runs jsonb not null, metrics jsonb not null, status text not null default 'submitted'
    check(status in ('submitted','accepted','needs_revision')), feedback text,
  unique(delivery_id,request_id)
);
create index class_releases_owner on public.class_task_releases(class_id,course_id,task_id,published_at desc);
create index class_deliveries_student on public.class_task_deliveries(student_id);
create index class_submissions_latest on public.class_task_submissions(delivery_id,created_at desc);
-- The HTTP API checks every request. Browser roles cannot read or mutate these server-owned relations directly.
do $$ declare tab text; begin
 foreach tab in array array['teaching_student_directory','teaching_classes','teaching_class_members','class_course_editions','class_task_releases','class_task_deliveries','class_task_submissions'] loop
  execute format('alter table public.%I enable row level security',tab);
  execute format('revoke all on public.%I from public, anon, authenticated',tab);
  execute format('grant select,insert,update,delete on public.%I to service_role',tab);
 end loop;
end $$;

-- Also serialize roster changes with publishing. A stale roster form must not silently remove new members.
create function public.save_teaching_class(p_actor uuid,p_id uuid,p_name text,p_students uuid[],p_previous uuid[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare roster uuid[];
begin
 if not exists(select from public.profiles where id=p_actor and role in ('teacher','admin')) then raise insufficient_privilege; end if;
 if exists(select from unnest(p_students) s where not exists(select from public.teaching_student_directory d join public.profiles p on p.id=d.student_id where d.teacher_id=p_actor and d.student_id=s and p.role='student')) then raise insufficient_privilege; end if;
 if p_id is null then
  insert into public.teaching_classes(teacher_id,name) values(p_actor,trim(p_name)) returning id into p_id;
 else
  perform 1 from public.teaching_classes where id=p_id and teacher_id=p_actor for update;
  if not found then raise insufficient_privilege; end if;
  select coalesce(array_agg(student_id order by student_id),'{}') into roster from public.teaching_class_members where class_id=p_id;
  if roster is distinct from array(select distinct s from unnest(p_previous) s order by s) then raise serialization_failure; end if;
  update public.teaching_classes set name=trim(p_name) where id=p_id;
 end if;
 delete from public.teaching_class_members where class_id=p_id and not(student_id=any(p_students));
 insert into public.teaching_class_members select p_id,s from unnest(p_students) s on conflict do nothing;
 return p_id;
end $$;

-- Only the first publication captures membership. Updates follow the same round; explicit reissue can add late joiners.
create function public.publish_class_tasks(p_actor uuid,p_class uuid,p_course text,p_revision int,p_map jsonb,p_tasks jsonb,p_mode text,p_expected_members uuid[],p_request uuid)
returns void language plpgsql security invoker set search_path='' as $$
<<publish_class_tasks>>
declare task jsonb; previous public.class_task_releases; release_id uuid; round_id uuid; roster uuid[];
begin
 perform 1 from public.teaching_classes where id=p_class and teacher_id=p_actor for update;
 if not found then raise insufficient_privilege; end if;
 perform 1 from public.courses where id=p_course and author_user_id=p_actor for share;
 if not found then raise insufficient_privilege; end if;
 perform 1 from public.course_authoring_drafts where course_id=p_course and revision=p_revision and author_user_id=p_actor for share;
 if not found then raise serialization_failure; end if;
 select coalesce(array_agg(student_id order by student_id),'{}') into roster from public.teaching_class_members where class_id=p_class;
 if cardinality(roster)=0 or roster is distinct from array(select distinct s from unnest(p_expected_members) s order by s) then raise serialization_failure; end if;
 insert into public.class_course_editions values(p_course,p_revision,p_map) on conflict do nothing;
 for task in select value from jsonb_array_elements(p_tasks) loop
  select * into previous from public.class_task_releases where class_id=p_class and course_id=p_course and task_id=task->>'id' order by published_at desc limit 1;
  -- Deterministic per task, class and publication request for safe retries of a new round.
  round_id:=case when previous.id is null or p_mode='new-round' then md5(p_class::text||p_course||p_request::text||(task->>'id'))::uuid else previous.round_id end;
  insert into public.class_task_releases(class_id,course_id,task_id,draft_revision,round_id,requirements)
    values(p_class,p_course,task->>'id',p_revision,round_id,task)
    on conflict on constraint class_task_version do nothing returning id into release_id;
  if release_id is null then
   select r.id into strict release_id from public.class_task_releases r where r.class_id=p_class and r.course_id=p_course and r.task_id=task->>'id' and r.round_id=publish_class_tasks.round_id and r.draft_revision=p_revision;
  end if;
  if previous.id is null or p_mode in ('new-round','reissue') then
   insert into public.class_task_deliveries(release_id,round_id,student_id)
    select release_id,round_id,s from unnest(roster) s on conflict do nothing;
  end if;
  update public.class_task_deliveries d set release_id=publish_class_tasks.release_id
   where d.round_id=publish_class_tasks.round_id and d.started_at is null and d.student_id=any(roster);
 end loop;
end $$;

create function public.start_class_delivery(p_actor uuid,p_delivery uuid,p_release uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
 update public.class_task_deliveries d set started_at=coalesce(started_at,now())
 where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release and exists(
 select from public.class_task_releases r join public.teaching_class_members m on m.class_id=r.class_id where r.id=d.release_id and m.student_id=p_actor);
 if not found then raise serialization_failure; end if;
end $$;

create function public.submit_class_work(p_actor uuid,p_delivery uuid,p_release uuid,p_request uuid,p_runs jsonb,p_metrics jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare previous public.class_task_submissions; existing uuid;
begin
 perform 1 from public.class_task_deliveries d where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release and d.started_at is not null and exists(
 select from public.class_task_releases r join public.teaching_class_members m on m.class_id=r.class_id where r.id=d.release_id and m.student_id=p_actor) for update;
 if not found then raise insufficient_privilege; end if;
 select id into existing from public.class_task_submissions where delivery_id=p_delivery and request_id=p_request and runs=p_runs;
 if found then return existing; end if;
 select * into previous from public.class_task_submissions where delivery_id=p_delivery order by created_at desc limit 1;
 if found and previous.status <> 'needs_revision' then raise serialization_failure; end if;
 insert into public.class_task_submissions(delivery_id,request_id,runs,metrics) values(p_delivery,p_request,p_runs,p_metrics) returning id into existing;
 return existing;
end $$;
revoke all on function public.save_teaching_class(uuid,uuid,text,uuid[],uuid[]),public.publish_class_tasks(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid),public.start_class_delivery(uuid,uuid,uuid),public.submit_class_work(uuid,uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.save_teaching_class(uuid,uuid,text,uuid[],uuid[]),public.publish_class_tasks(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid),public.start_class_delivery(uuid,uuid,uuid),public.submit_class_work(uuid,uuid,uuid,uuid,jsonb,jsonb) to service_role;

create function public.search_teaching_directory(p_actor uuid,p_search text)
returns table(id uuid,name text,number text) language sql stable security invoker set search_path='' as $$
 select p.id,p.display_name,d.student_number from public.teaching_student_directory d join public.profiles p on p.id=d.student_id
 where d.teacher_id=p_actor and p.role='student' and length(trim(p_search))>0
 and (strpos(lower(p.display_name),lower(trim(p_search)))>0 or strpos(lower(d.student_number),lower(trim(p_search)))>0)
 order by p.display_name,d.student_number limit 40
$$;
revoke all on function public.search_teaching_directory(uuid,text) from public,anon,authenticated;
grant execute on function public.search_teaching_directory(uuid,text) to service_role;
