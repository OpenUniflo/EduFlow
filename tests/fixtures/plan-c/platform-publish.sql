-- Synthetic local regression only. Always roll back the publication and actor.
begin;
do $test$
declare
  actor uuid:=gen_random_uuid();
  course text:='sample-platform-'||actor;
  task jsonb:='{"id":"a","mode":"instruction","title":"Sample","order":0,"completionCriterion":"accepted","outputContract":{"outputs":[{"id":"o","type":"text","field":"answer","name":"Answer"}],"references":[]}}';
  payload jsonb;
begin
  insert into auth.users(id) values(actor);
  insert into public.profiles(id,role) values(actor,'teacher') on conflict(id) do update set role='teacher';
  insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values(course,'Sample','','1',actor,false,'draft');
  payload:=jsonb_build_object('state','{}'::jsonb,'previewRuntime',jsonb_build_object(
    'course',jsonb_build_object('id',course,'title','Sample'),'assignments',jsonb_build_array(task)));
  insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload)
    values(course,actor,2,payload);
  begin
    perform public.publish_platform_tasks(course,1,actor,'[]');
    raise exception 'Empty projection accepted';
  exception when raise_exception then
    if sqlerrm<>'Task projection does not match draft' then raise; end if;
  end;
  begin
    perform public.publish_platform_tasks(course,1,actor,jsonb_build_array(task||'{"practice":{"cases":[{"expected":1}]}}'));
    raise exception 'Private grading content accepted';
  exception when check_violation then null;
  end;
  perform public.publish_platform_tasks(course,1,actor,jsonb_build_array(task));
  if not exists(select from public.course_assignments where course_id=course and id='a'
    and completion_criterion='accepted' and output_contract=task->'outputContract')
    then raise exception 'Missing published settings';end if;
end $test$;
rollback;
