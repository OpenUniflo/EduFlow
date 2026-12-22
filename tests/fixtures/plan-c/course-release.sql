-- Isolated local database only. Roll back the entire synthetic class.
\set ON_ERROR_STOP on
begin;
do $$
declare
  teacher uuid := gen_random_uuid();
  student uuid := gen_random_uuid();
  room uuid := gen_random_uuid();
  course text := gen_random_uuid()::text;
  point text := 'draft-' || gen_random_uuid()::text;
  request uuid := gen_random_uuid();
  second_room uuid := gen_random_uuid();
  snapshot jsonb;
  tasks jsonb := '[{"id":"practice","title":"Sample task"}]';
  item jsonb := jsonb_build_object('id',point,'title','Sample point','description','Sample reading');
begin
  if exists(select 1 from unnest(array['anon','authenticated']) browser
      where has_function_privilege(browser,'public.publish_class_course(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid,jsonb)','execute')
        or has_table_privilege(browser,'public.class_course_access','select,insert,update,delete')
        or has_table_privilege(browser,'public.class_course_point_positions','select,insert,update,delete')) then
    raise exception 'Browser can bypass release checks';
  end if;
  insert into auth.users(id) values (teacher),(student);
  insert into public.profiles(id,role) values (teacher,'teacher'),(student,'student');
  insert into public.teaching_classes(id,teacher_id,name) values(room,teacher,'Sample class');
  insert into public.teaching_class_members(class_id,student_id) values(room,student);
  insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values(course,'Sample course','','1',teacher,true,'draft');
  insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload)
    values(course,teacher,2,jsonb_build_object('state',jsonb_build_object('addedKnowledgeCandidates',jsonb_build_array(item))));
  snapshot := jsonb_build_object('title','Sample course','chapters',jsonb_build_array(jsonb_build_object(
    'id','ch','nodes',jsonb_build_array(item || '{"content":"Sample reading","tasks":[{"id":"practice","title":"Sample task"}],"materials":[]}'::jsonb))));
  begin
    perform public.publish_class_course(student,room,course,1,snapshot,'[]','update',array[student],request,'{}');
    raise exception 'Student could publish';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.publish_class_course(teacher,room,course,1,snapshot,'[]','update',array[teacher],request,'{}');
    raise exception 'Stale roster accepted';
  exception when serialization_failure then null;
  end;
  begin
    perform public.publish_class_course(teacher,room,course,1,'{"chapters":[]}','[]','update',array[student],request,'{}');
    raise exception 'Empty course accepted';
  exception when invalid_parameter_value then null;
  end;
  for i in 1..2 loop
    perform public.publish_class_course(teacher,room,course,1,snapshot,'[]','update',array[student],request,'{}');
  end loop;
  if (select count(*) from public.class_course_access where class_id=room and student_id=student) <> 1
     or (select count(*) from public.class_course_point_positions where course_id=course) <> 1
     or exists(select from public.class_task_releases where class_id=room)
     or exists(select from public.class_task_deliveries where student_id=student) then
    raise exception 'Reading access was not independent and idempotent';
  end if;
  insert into public.teaching_classes(id,teacher_id,name) values(second_room,teacher,'Second class');
  insert into public.teaching_class_members(class_id,student_id) values(second_room,student);
  perform public.publish_class_course(teacher,second_room,course,1,snapshot,'[]','update',array[student],gen_random_uuid(),'{}');
  request := gen_random_uuid();
  for i in 1..2 loop
    perform public.publish_class_course(teacher,room,course,1,snapshot,tasks,'update',array[student],request,'{"practice":null}');
  end loop;
  if (select count(*) from public.class_task_deliveries where student_id=student) <> 1
    or exists(select from public.class_task_releases where class_id=second_room)
    or (select count(*) from public.class_course_access where student_id=student) <> 2 then
    raise exception 'Issuing a task crossed classes or duplicated deliveries';
  end if;
  delete from public.teaching_class_members where class_id=room and student_id=student;
  if exists(select from public.class_course_access where class_id=room) then raise exception 'Access survived withdrawal'; end if;
  if not exists(select from public.class_course_access where class_id=second_room) then raise exception 'Unrelated grant revoked'; end if;
end $$;
rollback;
