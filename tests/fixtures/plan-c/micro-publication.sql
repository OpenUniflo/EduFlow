-- Run with psql -v ON_ERROR_STOP=1 on the disposable local stack.
begin;
do $test$
declare
  actor uuid:=gen_random_uuid();
  course text:='sample-platform-'||actor;
  point text:='sample-point-'||actor;
  draft jsonb; path jsonb; frozen jsonb; snapshot jsonb; history jsonb;
begin
  insert into auth.users(id) values(actor);
  insert into public.profiles(id,role) values(actor,'teacher') on conflict(id) do update set role='teacher';
  insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
    values(course,'Sample','','1',actor,false,'draft');
  insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
    values(point,'Sample','','conceptual','[]','global','[]',point||':r1','active');
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(point||':r1',point,1,'Sample','','conceptual','[]',actor::text,'Sample');
  path:=jsonb_build_object('id','sample-fresh','courseId',course,'knowledgeId',point,'scope','course',
    'title','New','mode','learn','required',false,'estimatedMinutes',1,'units',
    '[{"id":"unit","position":0,"title":"Unit","estimatedMinutes":1,"steps":[{"id":"step","kind":"explanation","title":"One","body":"Text"}]}]'::jsonb);
  set constraints public.track_library_publication immediate;
  draft:=jsonb_build_object('pointReferences',jsonb_build_object(point,jsonb_build_object('revisionId',point||':r1')),
    'microPathsEdited',true,'microPaths',jsonb_build_array(path),
    'microEdits','[{"id":"sample-fresh"}]'::jsonb);
  insert into public.course_authoring_drafts(course_id,author_user_id,schema_version,payload)
    values(course,actor,2,jsonb_build_object('state',draft,'previewRuntime',jsonb_build_object(
      'course',jsonb_build_object('id',course,'title','Sample'),'assignments','[]'::jsonb,
      'chapters','[{"id":"ch","title":"Chapter","order":0}]'::jsonb,
      'lessons','[{"id":"l","chapterId":"ch","title":"Lesson","order":0}]'::jsonb,
      'curriculumCoverages',jsonb_build_array(jsonb_build_object('id','cc','lessonId','l','nodeId',point,'role','introduce','order',0)))));
  snapshot:=jsonb_build_object('chapters',
    jsonb_build_array(jsonb_build_object('id','ch','nodes',jsonb_build_array(
      jsonb_build_object('id',point,'revisionId',point||':r1','tasks','[]'::jsonb)))));

  -- A mandatory version without a single step must not be reissued by adding
  -- an unrelated elective. Preserve its exact history and replace it explicitly.
  begin
    insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,required,estimated_minutes,status,revision)
      values('sample-incomplete',point,course,'course','Original','learn',true,2,'published',9);
    insert into public.user_micro_path_progress(user_id,path_id,status,started_at)
      values(actor,'sample-incomplete','in_progress',now());
    select to_jsonb(p) into frozen from public.micro_learning_paths p where id='sample-incomplete';
    select to_jsonb(g) into history from public.user_micro_path_progress g where path_id='sample-incomplete';
    begin
      perform public.publish_platform_tasks(course,1,actor,'[]',snapshot);
      raise exception 'Republished incomplete mandatory activity';
    exception when serialization_failure then
      if sqlerrm<>'Edition Micro changed' then raise; end if;
    end;
    if not exists(select from public.courses where id=course and lifecycle='draft' and revision='1')
      or not exists(select from public.course_authoring_drafts where course_id=course and revision=1 and payload->'state'=draft)
      or exists(select from private.platform_editions where course_id=course)
      or exists(select from public.micro_learning_paths where id='sample-fresh')
      or not exists(select from public.micro_learning_paths p where to_jsonb(p)=frozen)
      or not exists(select from public.user_micro_path_progress g where to_jsonb(g)=history)
      then raise exception 'Partial write after incomplete publication'; end if;
    update public.course_authoring_drafts set revision=2,payload=jsonb_set(
      jsonb_set(payload,'{state,microPaths,0,required}','true'),'{state,microEdits}',
      '[{"id":"sample-incomplete","revision":9,"archive":true},{"id":"sample-fresh"}]')
      where course_id=course;
    perform public.publish_platform_tasks(course,2,actor,'[]',snapshot);
    if not exists(select from public.micro_learning_paths where id='sample-incomplete' and status='archived' and revision=9)
      or exists(select from public.micro_units where path_id='sample-incomplete')
      or not exists(select from public.user_micro_path_progress g where to_jsonb(g)=history)
      or not exists(select from private.platform_editions where course_id=course
        and jsonb_array_length(content->'paths')=1 and content#>>'{paths,0,id}'='sample-fresh'
        and content#>'{paths,0,required}'='true' and micro_basis#>>'{step,0}'='sample-fresh')
      then raise exception 'Incomplete replacement or lost history'; end if;
    raise sqlstate 'ZX301';
  exception when sqlstate 'ZX301' then null; end;

  -- A separate complete v9 stays unchanged when the elective is published.
  insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,required,estimated_minutes,status,revision)
    values('sample-old',point,course,'course','Original','learn',true,2,'published',9);
  insert into public.micro_units(id,path_id,title,position,required,estimated_minutes)
    values('old-unit','sample-old','Original unit',0,true,2);
  insert into public.micro_steps(id,unit_id,position,kind,title,content)
    values('old-step','old-unit',0,'explanation','Original step','Original text');
  insert into public.user_micro_path_progress(user_id,path_id,status,started_at)
    values(actor,'sample-old','in_progress',now());
  select to_jsonb(p) into frozen from public.micro_learning_paths p where id='sample-old';
  perform public.publish_platform_tasks(course,1,actor,'[]',snapshot);
  if not exists(select from public.micro_learning_paths p where to_jsonb(p)=frozen)
    or not exists(select from public.micro_steps where id='step') then raise exception 'Unexpected replacement'; end if;
  begin
    perform private.publish_micro_edits(course,draft);
    raise exception 'Accepted stale creation';
  exception when sqlstate 'PT409' then null; end;
  perform private.publish_micro_edits(course,draft||'{"microEdits":[{"id":"sample-fresh","revision":1}]}');
  if not exists(select from public.micro_learning_paths where id='sample-fresh' and revision=2)
    then raise exception 'Unversioned edit'; end if;
  begin
    perform private.publish_micro_edits(course,jsonb_build_object('microPaths',jsonb_build_array(path||'{"id":"sample-old"}'),
      'microEdits','[{"id":"sample-old","revision":9}]'::jsonb));
    raise exception 'Overwrote active history';
  exception when sqlstate 'PT409' then
    if sqlerrm<>'micro_version_in_use' then raise; end if;
  end;
  perform private.publish_micro_edits(course,'{"microPaths":[],"microEdits":[{"id":"sample-old","revision":9,"archive":true}]}');
  if not exists(select from public.micro_learning_paths where id='sample-old' and status='archived' and revision=9)
    or not exists(select from public.user_micro_path_progress where path_id='sample-old' and user_id=actor)
    then raise exception 'Lost archived history'; end if;
end $test$;
rollback;
