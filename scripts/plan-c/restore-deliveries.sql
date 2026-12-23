-- Only anonymous numeric ranks and flags. Keep the expected rows local to this transaction.
begin;
do $$ begin
  if current_database() !~ '^eduflow_rehearsal_[0-9]+_[0-9]+$'
     or current_setting('eduflow.rehearse_copy',true) is distinct from 'on'
     or exists(select from auth.users) or exists(select from public.class_task_releases)
  then raise exception 'Expected empty rehearsal copy'; end if;
end $$;
create temp table incoming(payload jsonb) on commit drop;
copy incoming from stdin;
__DELIVERY_DATA__
\.
create temp table expected on commit drop as
select x.* from incoming, lateral jsonb_to_recordset(payload) as x(
 cohort int,course int,edition int,task int,round_no int,publication int,
 learner int,started boolean,visible boolean,member boolean,archived boolean,consistent boolean,submitted boolean
);
create function pg_temp.sample_id(kind text,n int) returns uuid language sql immutable as $$
 select md5('sample-legacy-'||kind||n)::uuid
$$;
insert into auth.users(id) select pg_temp.sample_id('teacher',1)
 union select pg_temp.sample_id('learner',learner) from expected where learner>0;
insert into public.profiles(id,role) values(pg_temp.sample_id('teacher',1),'teacher');
insert into public.profiles(id,role)
 select distinct pg_temp.sample_id('learner',learner),'student' from expected where learner>0;
insert into public.teaching_classes(id,teacher_id,name)
 select distinct pg_temp.sample_id('cohort',cohort),pg_temp.sample_id('teacher',1),'Sample' from expected;
insert into public.teaching_class_members(class_id,student_id)
 select distinct pg_temp.sample_id('cohort',cohort),pg_temp.sample_id('learner',learner)
 from expected where member;
insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
 select distinct 'sample-'||course,'Sample','','1',pg_temp.sample_id('teacher',1),true,'draft' from expected;
do $$
declare item record;
begin
 for item in select distinct course,edition from expected order by course,edition loop
  -- Mirror authoring's insert / compare-and-swap. INSERT ... ON CONFLICT
  -- fires the version reservation first, consuming the same revision twice.
  update public.course_authoring_drafts set revision=item.edition
    where course_id='sample-'||item.course and revision=item.edition-1;
  if not found then
    insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload,revision)
      values('sample-'||item.course,pg_temp.sample_id('teacher',1),2,'{"state":{}}',item.edition);
  end if;
  insert into public.class_course_editions(course_id,revision,course_map)
   values('sample-'||item.course,item.edition,'{"title":"Sample","chapters":[]}');
 end loop;
end $$;
insert into public.class_task_releases(id,class_id,course_id,task_id,round_id,draft_revision,requirements,published_at)
 select distinct pg_temp.sample_id('release',publication),pg_temp.sample_id('cohort',cohort),
  'sample-'||course,'task-'||task,pg_temp.sample_id('round',round_no),edition,
  '{"title":"Sample","courseTitle":"Sample"}'::jsonb,
  timestamptz '2000-01-01 UTC'+publication*interval '1 second' from expected;
insert into public.class_task_deliveries(id,release_id,round_id,student_id,started_at)
 select pg_temp.sample_id('delivery-'||publication||'-',learner),pg_temp.sample_id('release',publication),
  pg_temp.sample_id('round',round_no),pg_temp.sample_id('learner',learner),
  case when started then timestamptz '2001-01-01 UTC' end from expected where learner>0;
update public.courses set lifecycle='archived'
 where id in (select 'sample-'||course from expected where archived);
do $$ begin
 if exists(select from expected e left join public.visible_class_deliveries v
    on v.id=pg_temp.sample_id('delivery-'||publication||'-',learner)
    where e.visible is distinct from (v.id is not null))
 then raise exception 'Legacy visibility cannot be reproduced'; end if;
end $$;
commit;
