-- Synthetic local regression only. Always roll back the publication and actor.
begin;
do $test$
declare
  actor uuid:=gen_random_uuid();
  course text:='sample-platform-'||actor;
  task jsonb:='{"id":"a","mode":"instruction","title":"Sample","order":0,"completionCriterion":"accepted","outputContract":{"outputs":[{"id":"o","type":"text","field":"answer","name":"Answer"}],"references":[]}}';
  payload jsonb;
  point text:='sample-point-'||actor;
  issued jsonb;
begin
  insert into auth.users(id) values(actor);
  insert into public.profiles(id,role) values(actor,'teacher') on conflict(id) do update set role='teacher';
  insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values(course,'Sample','','1',actor,false,'draft');
  insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
    values(point,'Sample','','conceptual','[]','global','[]',point||':r1','active');
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(point||':r1',point,1,'Sample','','conceptual','[]',actor::text,'Sample');
  set constraints public.track_library_publication immediate;
  issued:=jsonb_build_object('chapters',jsonb_build_array(jsonb_build_object('id','ch','nodes',jsonb_build_array(
    jsonb_build_object('id',point,'revisionId',point||':r1','tasks',jsonb_build_array(task))))));
  payload:=jsonb_build_object('state',jsonb_build_object('pointReferences',
    jsonb_build_object(point,jsonb_build_object('revisionId',point||':r1'))),'previewRuntime',jsonb_build_object(
    'course',jsonb_build_object('id',course,'title','Sample'),'assignments',jsonb_build_array(task)));
  insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload)
    values(course,actor,2,payload);
  begin
    perform public.publish_platform_tasks(course,1,actor,jsonb_build_array(task));
    raise exception 'Accepted a standard publication without the map';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.publish_platform_tasks(course,1,actor,'[]',issued);
    raise exception 'Empty projection accepted';
  exception when raise_exception then
    if sqlerrm<>'Task projection does not match draft' then raise; end if;
  end;
  begin
    perform public.publish_platform_tasks(course,1,actor,jsonb_build_array(task||'{"practice":{"cases":[{"expected":1}]}}'),issued);
    raise exception 'Private grading content accepted';
  exception when check_violation then null;
  end;
  perform public.publish_platform_tasks(course,1,actor,jsonb_build_array(task),issued,jsonb_build_array(task));
  if not exists(select from public.course_assignments where course_id=course and id='a'
    and completion_criterion='accepted' and output_contract=task->'outputContract')
    then raise exception 'Missing published settings';end if;
end $test$;
rollback;
