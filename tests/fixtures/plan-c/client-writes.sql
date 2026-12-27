-- Local only. Check the same authenticated role as the API, including RLS.
\set ON_ERROR_STOP on
begin;
do $fixture$
declare
  teacher uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  course text := gen_random_uuid()::text;
  session_key uuid := gen_random_uuid();
  seq bigint;
  observed text;
begin
  insert into auth.users(id) values (teacher),(learner);
  insert into public.profiles(id,role) values (teacher,'teacher'),(learner,'student');
  insert into public.courses(id,title,description,revision,lifecycle,author_user_id)
    values(course,'Sample','','1','published',teacher);
  insert into public.materials(course_id,id,display_order,title,material_type) values(course,'sample',0,'Sample','article');
  insert into public.material_segments(course_id,material_id,id,display_order,title)
    values(course,'sample','first',0,'Sample section');
  perform set_config('request.jwt.claim.sub',teacher::text,true);
  set local role authenticated;
  if not exists(select from public.courses where id=course) then raise exception 'Read path missing'; end if;
  begin
    update public.courses set title='Changed' where id=course;
    raise exception 'Direct course update did not require the course service';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',learner::text,true);
  begin
    perform public.record_course_activity(learner,course,'1','join',p_activity_version=>'none');
    raise exception 'Owner can invoke a service-only course command';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.user_course_states(user_id,course_id) values(learner,course);
    raise exception 'Owner directly joined a course';
  exception when insufficient_privilege then null;
  end;
  set local role service_role;
  observed:=public.record_course_activity(learner,course,'1','join',p_activity_version=>'none')->>'activityVersion';
  set local role authenticated;
  if not exists(select from public.user_course_states where user_id=learner and course_id=course and is_active)
    then raise exception 'Cannot read joined course'; end if;
  begin
    update public.user_course_states set is_active=false where course_id=course and user_id=learner;
    raise exception 'Owner directly deactivated a course';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.user_material_states(user_id,course_id,material_id,progress) values(learner,course,'sample',0);
    raise exception 'Owner directly created material progress';
  exception when insufficient_privilege then null;
  end;
  set local role service_role;
  observed:=public.record_course_activity(learner,course,'1','read','sample',null,'first',null,array['first'],observed)->>'activityVersion';
  perform public.record_course_activity(learner,course,'1','leave',p_activity_version=>observed);
  set local role authenticated;
  if not exists(select from public.user_course_states where user_id=learner and course_id=course and not is_active)
    then raise exception 'Cannot deactivate own course'; end if;
  if not exists(select from public.user_material_states where user_id=learner and course_id=course
      and material_id='sample' and recent_segment_id='first' and progress=100)
    then raise exception 'Cannot save own material progress'; end if;
  begin
    update public.user_material_states set progress=10 where course_id=course and user_id=learner;
    raise exception 'Owner directly changed material progress';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.user_course_states where course_id=course and user_id=learner;
    raise exception 'Owner can delete course state and cascade to assignment records';
  exception when insufficient_privilege then null;
  end;
  insert into public.assistant_sessions(id,user_id,title) values(session_key,learner,'Sample');
  insert into public.assistant_messages(session_id,role,content,context_snapshot) values(session_key,'user','Sample','{}') returning sequence into seq;
  if seq is null then raise exception 'Missing generated sequence'; end if;
  perform set_config('request.jwt.claim.sub',teacher::text,true);
  if exists(select from public.assistant_messages where session_id=session_key) or
    exists(select from public.user_course_states where user_id=learner) or
    exists(select from public.user_material_states where user_id=learner)
    then raise exception 'Cross-user read'; end if;
  begin
    update public.user_course_states set is_active=true where course_id=course and user_id=learner;
    raise exception 'Cross-user progress write';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',learner::text,true);
  delete from public.assistant_sessions where id=session_key;
  if not found then raise exception 'Owner session deletion blocked'; end if;
end $fixture$;
rollback;
