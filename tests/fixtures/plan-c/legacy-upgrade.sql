-- Dedicated Docker scratch DB only. Committed so the same rows cross the migration boundary.
\set ON_ERROR_STOP on
begin;
do $$
declare
  teacher uuid:=gen_random_uuid();
  student uuid:=gen_random_uuid();
  room uuid:=gen_random_uuid();
  other_room uuid:=gen_random_uuid();
  other_student uuid:=gen_random_uuid();
  course text:='sample-upgrade-'||room;
  task jsonb:='[{"id":"legacy","title":"Sample practice","courseTitle":"Sample upgrade","knowledge":[],"prerequisites":[]}]';
  snapshot jsonb:='{"title":"Sample upgrade","chapters":[{"id":"chapter","title":"Sample","nodes":[{"id":"legacy-position","title":"Sample","content":"","materials":[],"tasks":[{"id":"legacy","title":"Sample practice"}]}]}]}';
  delivery uuid;
  receipt uuid;
begin
  if (select count(*) from supabase_migrations.schema_migrations)<>220
    or exists(select from auth.users) or exists(select from public.class_task_deliveries)
    or current_setting('plan_c.fixture',true) is distinct from 'isolated-upgrade' then
    raise exception 'Needs an empty local upgrade test database at migration 220';
  end if;
  insert into auth.users(id) values(teacher),(student);
  insert into public.profiles(id,role) values(teacher,'teacher'),(student,'student');
  insert into public.teaching_classes(id,teacher_id,name) values(room,teacher,'Sample upgrade');
  insert into public.teaching_class_members(class_id,student_id) values(room,student);
  insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values(course,'Sample upgrade','','1',teacher,true,'draft');
  insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload)
    values(course,teacher,2,'{"state":{}}');
  for i in 1..2 loop
    perform public.publish_selected_class_tasks(teacher,room,course,1,snapshot,task,'new-round',array[student],gen_random_uuid(),
      jsonb_build_object('legacy',(select round_id from public.class_task_releases limit 1)));
    select d.id into strict delivery from public.class_task_deliveries d where d.started_at is null;
    perform public.start_class_delivery(student,delivery,(select release_id from public.class_task_deliveries where id=delivery));
    insert into public.class_task_submissions(delivery_id,request_id,runs,metrics,artifact)
      values(delivery,gen_random_uuid(),'[]','{}',
        '{"version":1,"workflowId":"sample","revision":1,"pack":{"format":"eduflow.workflow","version":2,"root":{"definition":{"nodes":[]}},"children":[]}}')
      returning id into receipt;
    perform public.review_class_submission(teacher,receipt,case when i=1 then 'accepted' else 'needs_revision' end,'Sample feedback');
  end loop;
  -- A14: this release has no position in its original class or revision.
  -- Only the other class receives the later chapter containing the same ID.
  task:='[{"id":"sample-unplaced","title":"Sample later practice","courseTitle":"Sample upgrade","knowledge":[],"prerequisites":[]}]';
  perform public.publish_selected_class_tasks(teacher,room,course,1,snapshot,task,'new-round',array[student],
    gen_random_uuid(),'{"sample-unplaced":null}');
  insert into auth.users(id) values(other_student);
  insert into public.profiles(id,role) values(other_student,'student');
  insert into public.teaching_classes(id,teacher_id,name) values(other_room,teacher,'Sample other class');
  insert into public.teaching_class_members(class_id,student_id) values(other_room,other_student);
  perform public.save_course_authoring_draft(course,teacher,2,
    '{"state":{"addedKnowledgeCandidates":[{"id":"draft-legacy-hidden","title":"Sample private point"}]}}',1);
  snapshot:=jsonb_insert(snapshot,'{chapters,1}',
    '{"id":"later","title":"Sample later chapter","nodes":[{"id":"draft-legacy-hidden","title":"Sample private point",
      "materials":[],"tasks":[{"id":"sample-unplaced","title":"Sample later practice"}]}]}');
  perform public.publish_selected_class_tasks(teacher,other_room,course,2,snapshot,task,'new-round',array[other_student],
    gen_random_uuid(),'{"sample-unplaced":null}');
  if not exists(select from public.knowledge_nodes where id='draft-legacy-hidden'
      and scope='user' and owner_id=teacher::text) then raise exception 'Missing original private point'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',student::text,true);
  if exists(select from public.knowledge_nodes where id='draft-legacy-hidden') then
    raise exception 'Other class point already visible before upgrade';
  end if;
  reset role;
end $$;
commit;
