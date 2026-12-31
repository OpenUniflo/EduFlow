-- Isolated local database only. Roll back the entire synthetic class.
\set ON_ERROR_STOP on
begin;
do $$
declare
  teacher uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  student uuid := gen_random_uuid();
  room uuid := gen_random_uuid();
  course text := gen_random_uuid()::text;
  point text := 'draft-' || gen_random_uuid()::text;
  request uuid := gen_random_uuid();
  second_room uuid := gen_random_uuid();
  shared_point text := 'shared-'||gen_random_uuid()::text;
  shared_item jsonb;
  path text:='path-'||course;
  unit text:='unit-'||course;
  step text:='step-'||course;
  copied text := 'draft-copy-'||gen_random_uuid()::text;
  candidate jsonb;
  release_key uuid;
  answer jsonb := '{"version":2,"response":{"kind":"answer","text":"First"}}';
  delivery_key uuid;
  submission_key uuid;
  access_id uuid;
  first_read timestamptz;
  snapshot jsonb;
  tasks jsonb := '[{"id":"practice","title":"Sample task","completionCriterion":"submitted","acceptanceCriteria":["Complete"]}]';
  planned jsonb := '[
    {"id":"practice","title":"Sample task","completionCriterion":"submitted"},
    {"id":"left","title":"Left","completionCriterion":"submitted"},
    {"id":"right","title":"Right","completionCriterion":"submitted"},
    {"id":"target","title":"Target","completionCriterion":"submitted"}]';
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
  insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
    values(shared_point,'Sample shared','Original','conceptual','[]','global','[]',shared_point||':r1','active');
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(shared_point||':r1',shared_point,1,'Sample shared','Original','conceptual','[]',teacher::text,'Sample');
  insert into private.point_reuse_rights(revision_id) values(shared_point||':r1');
  insert into public.micro_learning_paths(id,knowledge_id,scope,title,mode,required,estimated_minutes,status,revision)
    values(path,shared_point,'global','Sample Micro','learn',true,1,'published',1);
  insert into public.micro_units(id,path_id,title,position,required,estimated_minutes) values(unit,path,'Unit',1,true,1);
  insert into public.micro_steps(id,unit_id,position,kind,title,content) values(step,unit,1,'explanation','Step','First');
  -- The teacher adopts the original when it is the current authorized edition.
  perform public.save_course_draft(teacher,course,0,jsonb_build_object('classPointVersion',1,
    'state',jsonb_build_object('courseId',course,'schemaVersion',2,'addedKnowledgeCandidates',jsonb_build_array(item),
      'pointReferences',jsonb_build_object(shared_point,jsonb_build_object('revisionId',shared_point||':r1'))),
    'previewRuntime',jsonb_build_object('course',jsonb_build_object('id',course),'assignments',planned)));
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(shared_point||':r2',shared_point,2,'Sample shared','New','conceptual','[]',teacher::text,'Sample');
  insert into private.point_reuse_rights(revision_id) values(shared_point||':r2');
  update public.knowledge_nodes set current_revision_id=shared_point||':r2',description='New' where id=shared_point;
  if not exists(select from public.class_draft_map_points where viewer_id=teacher and node_id=point)
    or exists(select from public.class_draft_map_points where viewer_id<>teacher and node_id=point)
    or exists(select from public.class_map_points where node_id=point)
    or has_table_privilege('authenticated','public.class_draft_map_points','select') then
    raise exception 'Draft visible outside author or missing from author map';
  end if;
  snapshot := jsonb_build_object('title','Sample course','chapters',jsonb_build_array(jsonb_build_object(
    'id','ch','nodes',jsonb_build_array(item || '{"content":"Sample reading","readingRequired":true,"materials":[]}'::jsonb
      || jsonb_build_object('tasks',planned)))));
  candidate:=jsonb_build_object('id',copied,'title','Sample copy','description','My version',
    'copiedFrom',jsonb_build_object('nodeId',shared_point,'revisionId',shared_point||':r1'));
  begin
    -- The same actor without a prior binding cannot take this old copy.
    update public.course_authoring_drafts set payload=payload#-'{state,pointReferences}' where course_id=course;
    update public.course_authoring_drafts set payload=jsonb_insert(payload,'{state,addedKnowledgeCandidates,1}',candidate)
      where course_id=course;
    raise exception 'Unverified old revision allowed';
  exception when insufficient_privilege then null; end;
  if exists(select from public.knowledge_nodes where id=copied) then raise exception 'Orphan copy'; end if;
  begin
    update public.course_authoring_drafts set payload=jsonb_set(payload,'{state,pointReferences}',
      jsonb_build_object(shared_point,jsonb_build_object('revisionId',shared_point||':r1'))) where course_id=course;
    update public.course_authoring_drafts set payload=jsonb_insert(payload,'{state,addedKnowledgeCandidates,1}',candidate)
      where course_id=course;
    update public.course_authoring_drafts set payload=payload where course_id=course;
    if (select count(*) from private.class_point_copy_sources where node_id=copied and revision_id=shared_point||':r1')<>1
      or exists(select from public.knowledge_edges where source_node_id=copied or target_node_id=copied)
      or exists(select from public.user_knowledge_states where node_id=copied) then
      raise exception 'Copy was duplicated or connected to original'; end if;
    begin
      update public.course_authoring_drafts set payload=payload#-'{state,addedKnowledgeCandidates,1,copiedFrom}' where course_id=course;
      raise exception 'Source could be erased';
    exception when insufficient_privilege then null; end;
    raise exception 'End temporary copy test' using errcode='PT299';
  exception when sqlstate 'PT299' then null; end;
  -- Replace a native step inside a rolled-back subtransaction only.
  begin
    insert into public.h5p_contents(id,content_type,title,storage_path,library_name,library_major,library_minor,
      status,revision,completion_policy,license,package_sha256)
    values(step,'question-set','Sample',step||'/1','H5P.QuestionSet',1,1,'published',1,'passed','CC0',repeat('b',64));
    update public.micro_steps set kind='interaction',
      interaction=jsonb_build_object('type','h5p','contentRef',step,'completionPolicy','passed') where id=step;
    insert into public.micro_step_attempts(user_id,knowledge_id,path_id,unit_id,step_id,path_revision,step_hash,
      criterion_refs,interaction_type,attempt_number,idempotency_key,response,outcome,completion_accepted)
      values(student,shared_point,path,unit,step,1,repeat('a',64),'[]','h5p',1,gen_random_uuid()::text,
        jsonb_build_object('contentRef',step,'contentRevision',1,'completionPolicy','passed','packageHash',repeat('b',64)),
        'reported_completion',true);
    if not exists(select from private.micro_progress_review where path_id=path and decision='exact')
      then raise exception 'No verified H5P proof'; end if;
    update public.micro_learning_paths set revision=2 where id=path;
    if not exists(select from private.micro_progress_review where path_id=path and decision='compatible')
      then raise exception 'Unchanged H5P content lost credit'; end if;
    update public.h5p_contents set revision=2,storage_path=step||'/2',package_sha256=repeat('c',64) where id=step;
    if not exists(select from private.micro_progress_review where path_id=path and decision='changed')
      then raise exception 'Reused proof after H5P package replacement'; end if;
    begin
      insert into public.micro_step_attempts(user_id,knowledge_id,path_id,unit_id,step_id,path_revision,step_hash,
        criterion_refs,interaction_type,attempt_number,idempotency_key,response,outcome,completion_accepted)
      values(student,shared_point,path,unit,step,2,repeat('a',64),'[]','h5p',2,gen_random_uuid()::text,
        jsonb_build_object('contentRef',step,'contentRevision',1,'completionPolicy','passed','packageHash',repeat('b',64)),
        'reported_completion',true);
      raise exception 'Stale H5P package accepted';
    exception when sqlstate 'PT409' then null;end;
    raise exception 'End temporary H5P proof test' using errcode='PT299';
  exception when sqlstate 'PT299' then null;end;
  shared_item := jsonb_build_object('id',shared_point,'title','Sample shared','content',E'Original\n\nAddition',
    'revisionId',shared_point||':r1','tasks','[]'::jsonb,'materials','[]'::jsonb);
  snapshot := jsonb_insert(snapshot,'{chapters,0,nodes,1}',shared_item);
  begin
    update public.course_authoring_drafts set payload=jsonb_set(payload,'{state,openChapterIds}','["ch"]') where course_id=course;
    begin
      update public.course_authoring_drafts set payload=payload-'classPointVersion' where course_id=course;
      raise exception 'Old app stripped scoped draft marker';
    exception when insufficient_privilege then null; end;
    begin
      perform public.publish_class_course(teacher,room,course,1,
        jsonb_insert(snapshot,'{chapters,1}','{"id":"hidden","nodes":[]}'),'[]','update',array[student],request,'{}');
      raise exception 'Hidden chapter published by old caller';
    exception when invalid_parameter_value then null; end;
    perform public.publish_class_course(teacher,room,course,1,snapshot,'[]','update',array[student],request,'{}');
    raise sqlstate 'ZX005';
  exception when sqlstate 'ZX005' then null;
  end;
  -- The course supplement and global path coexist without sharing credit.
  declare
    scoped jsonb:=jsonb_set(snapshot #- '{chapters,0,nodes,0}','{courseMicro}',
      jsonb_build_array(jsonb_build_object('pointId',shared_point,'id',path||'-extra','revision',1)));
  begin
    update public.courses set lifecycle='published',class_scoped=false where id=course;
    insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,required,estimated_minutes,status,revision)
      values(path||'-extra',shared_point,course,'course','Supplement','learn',true,1,'published',1);
    insert into public.micro_units(id,path_id,title,position,required,estimated_minutes)
      values(unit||'-extra',path||'-extra','Unit',1,true,1);
    insert into public.micro_steps(id,unit_id,position,kind,title,content)
      values(step||'-extra',unit||'-extra',1,'explanation','Step','First');
    begin
      perform public.publish_class_course(teacher,room,course,1,jsonb_set(scoped,'{courseMicro,0,revision}','2'),
        '[]','update',array[student],request,'{}');
      raise exception 'Stale Micro revision published';
    exception when serialization_failure then null; end;
    begin
      perform public.publish_class_course(teacher,room,course,1,jsonb_set(scoped,'{courseMicro,0,required}','false'),
        '[]','update',array[student],request,'{}');
      raise exception 'Required supplement was accepted as optional';
    exception when serialization_failure then null; end;
    perform public.publish_class_course(teacher,room,course,1,scoped,'[]','update',array[student],request,'{}');
    perform public.publish_class_course(teacher,room,course,1,scoped,'[]','update',array[student],request,'{}');
    if (select course_map from public.class_course_editions where course_id=course and revision=1) is distinct from scoped
      then raise exception 'Reissue changed the existing map'; end if;
    begin
      update public.micro_steps set content='Changed' where id=step||'-extra';
      perform public.publish_class_course(teacher,room,course,1,scoped,'[]','update',array[student],request,'{}');
      raise exception 'Old required supplement reissued with changed content';
    exception when serialization_failure then null; end;
    begin
      perform private.publish_micro_edits(course,jsonb_build_object('microPaths','[]'::jsonb,
        'microEdits',jsonb_build_array(jsonb_build_object('id',path||'-extra','revision',1,'archive',true))));
      raise exception 'Retired a path with active learners';
    exception when sqlstate 'PT409' then
      if sqlerrm<>'micro_active_grant' then raise; end if;
    end;
    if (select count(*) from public.teacher_issued_micro(teacher,room,course,1) where available)<>2
      or exists(select from public.teacher_issued_micro(outsider,room,course,1))
      or exists(select from public.teacher_issued_micro(teacher,second_room,course,1))
      or exists(select from public.teacher_issued_micro(teacher,room,course,2))
      then raise exception 'Incorrect teacher preview isolation'; end if;
    if (select count(*) from public.class_issued_micro_progress(student) where available)<>2
      or (select count(*) from public.class_issued_micro_progress(student) where source_course_id is null)<>1
      or exists(select from public.class_issued_micro_progress(outsider))
      then raise exception 'Incorrect platform Micro scope'; end if;
    insert into public.micro_step_attempts(user_id,knowledge_id,path_id,unit_id,step_id,path_revision,
      step_hash,criterion_refs,interaction_type,attempt_number,idempotency_key,outcome,completion_accepted)
      values(student,shared_point,path||'-extra',unit||'-extra',step||'-extra',1,repeat('a',64),'[]','read',1,gen_random_uuid()::text,'observed',true);
    update public.micro_steps set content='Changed' where id=step||'-extra';
    if exists(select from public.teacher_issued_micro(teacher,room,course,1)
              where source_course_id=course and available) then raise exception 'Preview used newer Micro'; end if;
    if not exists(select from public.class_issued_micro_progress(student)
        where source_course_id=course and completed_at is not null and not available)
      or exists(select from public.class_issued_micro_progress(student) where source_course_id is null and completed_at is not null)
      then raise exception 'Supplement credit lost or applied to global path'; end if;
    raise sqlstate 'ZX006';
  exception when sqlstate 'ZX006' then null;
  end;
  declare
    only_micro jsonb:=jsonb_set(snapshot #- '{chapters,0,nodes,0}','{chapters,0,nodes,0,content}','""');
    next_draft jsonb;
    saved_revision int;
  begin
    insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
      values(shared_point||':empty',shared_point,3,'Sample shared','','conceptual','[]',teacher::text,'Sample');
    insert into private.point_reuse_rights(revision_id) values(shared_point||':empty');
    update public.knowledge_nodes set current_revision_id=shared_point||':empty',description='' where id=shared_point;
    only_micro:=jsonb_set(only_micro,'{chapters,0,nodes,0,revisionId}',to_jsonb(shared_point||':empty'));
    select jsonb_set(payload,array['state','pointReferences',shared_point,'revisionId'],to_jsonb(shared_point||':empty'))
      into strict next_draft from public.course_authoring_drafts where course_id=course;
    begin
      update public.micro_learning_paths set status='draft' where id=path;
      saved_revision:=(public.save_course_draft(teacher,course,1,next_draft)->>'revision')::int;
      if not exists(select from public.course_release_micro(teacher,course,saved_revision,'class',
        jsonb_build_array(jsonb_build_object('node_id',shared_point,'revision_id',shared_point||':empty'))) m
        where m.knowledge_id=shared_point and m.path_id is null and not m.issue)
        then raise exception 'Empty authorized source was not resolved'; end if;
      perform public.publish_class_course(teacher,room,course,saved_revision,
        jsonb_set(only_micro,'{chapters,0,nodes,0,materials}','[{"id":"attachment"}]'),
        '[]','update',array[student],request,'{}');
      raise exception 'Attachment and unpublished Micro counted as activity';
    exception when invalid_parameter_value then null; end;
    if exists(select from public.class_course_editions where course_id=course)
      or exists(select from public.class_course_access where course_id=course)
      then raise exception 'Rejected empty edition left a partial issue'; end if;
    saved_revision:=(public.save_course_draft(teacher,course,1,next_draft)->>'revision')::int;
    perform public.publish_class_course(teacher,room,course,saved_revision,only_micro,'[]','update',array[student],request,'{}');
    if not exists(select from public.class_issued_micro_progress(student) where source_course_id is null and path_id=path and available)
      or exists(select from public.class_task_deliveries where student_id=student)
      then raise exception 'Micro-only publication lost path or invented task'; end if;
    raise sqlstate 'ZX004';
  exception when sqlstate 'ZX004' then null;
  end;
  declare
    parent text:='outside-'||course;
  begin
    insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
      values(parent,'Earlier','','conceptual','[]','global','[]',parent||':r1','active');
    insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
      values(parent||':r1',parent,1,'Earlier','','conceptual','[]',teacher::text,'Sample');
    insert into public.knowledge_edges(id,source_node_id,target_node_id,relation,prerequisite_strength,reason)
      values('edge-'||course,parent,shared_point,'prerequisite','hard','Sample');
    perform public.publish_class_course(teacher,room,course,1,snapshot,'[]','update',array[student],gen_random_uuid(),'{}');
    if not exists(select from public.class_external_blocks(student) where node_id=shared_point)
      or exists(select from public.class_external_blocks(outsider))
      or has_function_privilege('authenticated','public.class_external_blocks(uuid)','execute') then
      raise exception 'External prerequisite lost or exposed';
    end if;
    delete from public.knowledge_edges where id='edge-'||course;
    if not exists(select from public.class_external_blocks(student) where node_id=shared_point) then
      raise exception 'Pinned prerequisite changed';
    end if;
    perform public.raise_user_knowledge_state(student,parent,'learned');
    if exists(select from public.class_external_blocks(student)) then raise exception 'Verified source ignored'; end if;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
  begin
    perform public.publish_class_course(teacher,room,course,1,jsonb_set(snapshot,'{chapters,0,nodes,1,content}','"Shortened"'),
      '[]','update',array[student],request,'{}');
    raise exception 'Edited source passed as a reference';
  exception when invalid_parameter_value then null;
  end;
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
  declare
    timed jsonb:=jsonb_set(snapshot,'{chapters,0,nodes,0,minimumReadingSeconds}','12');
    a uuid;
    b uuid;
    tick jsonb;
  begin
    perform public.publish_class_course(teacher,room,course,1,timed,'[]','update',array[student],request,'{}');
    select id into strict access_id from public.class_course_access where class_id=room and student_id=student;
    if has_function_privilege('authenticated','public.observe_class_reading(uuid,uuid,text,uuid)','execute')
      or has_table_privilege('service_role','private.class_reading_ticks','insert') then
      raise exception 'Untrusted timer write'; end if;
    begin
      perform public.observe_class_reading(teacher,access_id,point,null);
      raise exception 'Another user started timer';
    exception when insufficient_privilege then null; end;
    a:=(public.observe_class_reading(student,access_id,point,null)->>'token')::uuid;
    update private.class_reading_ticks set observed_at=clock_timestamp()-interval '16 seconds' where token=a;
    tick:=public.observe_class_reading(student,access_id,point,a);
    if tick->>'elapsed'<>'0' then raise exception 'Offline time counted'; end if;
    a:=(tick->>'token')::uuid;
    b:=(public.observe_class_reading(student,access_id,point,null)->>'token')::uuid;
    update private.class_reading_ticks set observed_at=clock_timestamp()-interval '8 seconds' where token in(a,b);
    perform public.observe_class_reading(student,access_id,point,a);
    perform public.observe_class_reading(student,access_id,point,b);
    tick:=public.observe_class_reading(student,access_id,point,b);
    if tick->>'elapsed'<>'8' then raise exception 'Overlap or replay credited'; end if;
    begin
      perform public.complete_class_point_reading(student,access_id,point);
      raise exception 'Duration bypassed';
    exception when sqlstate 'PT409' then null; end;
    update private.class_reading_ticks set observed_at=clock_timestamp()-interval '13 seconds' where token=(tick->>'token')::uuid;
    tick:=public.observe_class_reading(student,access_id,point,(tick->>'token')::uuid);
    if tick->>'elapsed'<>'13' or tick->>'token' is not null or exists(select from public.class_point_readings where student_id=student)
      then raise exception 'Time alone completed reading or session stayed open'; end if;
    first_read:=public.complete_class_point_reading(student,access_id,point);
    -- The unchanged text keeps the observed intervals, but raising the
    -- threshold must not make the old confirmation cover the new edition.
    update public.course_authoring_drafts set revision=2 where course_id=course;
    perform public.publish_class_course(teacher,room,course,2,
      jsonb_set(timed,'{chapters,0,nodes,0,minimumReadingSeconds}','30'),
      '[]','update',array[student],gen_random_uuid(),'{}');
    select id into strict access_id from public.class_course_access where class_id=room and student_id=student and revision=2;
    tick:=public.observe_class_reading(student,access_id,point,null);
    if tick->>'elapsed'<>'13' or tick->>'required'<>'30' then
      raise exception 'Unchanged reading lost time or kept the old requirement';
    end if;
    begin
      perform public.complete_class_point_reading(student,access_id,point);
      raise exception 'Earlier confirmation bypassed a higher threshold';
    exception when sqlstate 'PT409' then null; end;
    if exists(select from public.effective_class_readings(student) where revision=2)
       or exists(select from public.effective_class_readings(outsider))
       or has_function_privilege('authenticated','public.effective_class_readings(uuid)','execute')
       or has_function_privilege('anon','public.effective_class_readings(uuid)','execute')
       then raise exception 'Reading credit crossed a threshold, user or role'; end if;
    update public.course_authoring_drafts set revision=3 where course_id=course;
    perform public.publish_class_course(teacher,room,course,3,timed,'[]','update',array[student],gen_random_uuid(),'{}');
    if not exists(select from public.effective_class_readings(student)
        where revision=3 and node_id=point and completed_at=first_read)
       or exists(select from public.class_point_readings where student_id=student and revision=3)
       then raise exception 'Matching reading lost its timestamp or minted a new event'; end if;
    update public.course_authoring_drafts set revision=4,
      payload=jsonb_set(payload,'{state,learningNotes}',jsonb_build_object(point,'Changed reading')) where course_id=course;
    perform public.publish_class_course(teacher,room,course,4,
      jsonb_set(timed,'{chapters,0,nodes,0,content}','"Changed reading"'),
      '[]','update',array[student],gen_random_uuid(),'{}');
    select id into strict access_id from public.class_course_access where class_id=room and student_id=student and revision=4;
    tick:=public.observe_class_reading(student,access_id,point,(tick->>'token')::uuid);
    if tick->>'elapsed'<>'0' or exists(select from public.class_point_readings where student_id=student and revision>1)
      or not exists(select from public.class_point_readings where student_id=student and revision=1 and completed_at=first_read)
      then raise exception 'Changed reading inherited time or rewrote the original confirmation'; end if;
    if exists(select from public.effective_class_readings(student) where revision=4)
       then raise exception 'Changed text inherited a confirmation'; end if;
    delete from public.teaching_class_members where class_id=room and student_id=student;
    if exists(select from public.effective_class_readings(student) where class_id=room)
       then raise exception 'Reading remained visible after withdrawal'; end if;
    raise sqlstate 'ZX002';
  exception when sqlstate 'ZX002' then null;
  end;
  for i in 1..2 loop
    perform public.publish_class_course(teacher,room,course,1,snapshot,'[]','update',array[student],request,'{}');
  end loop;
  if (select count(*) from public.class_course_access where class_id=room and student_id=student) <> 1
     or (select count(*) from public.class_course_point_positions where course_id=course) <> 2
     or not exists(select from public.class_course_point_positions where course_id=course and node_revision_id=shared_point||':r1')
     or exists(select from public.class_task_releases where class_id=room)
     or exists(select from public.class_task_deliveries where student_id=student) then
    raise exception 'Reading access was not independent and idempotent';
  end if;
  if exists(select from public.class_draft_map_points where node_id=point)
    or exists(select from public.class_map_points where viewer_id=outsider)
    or (select count(*) from public.class_map_points where viewer_id=teacher and authored and node_id=point)<>1
    or (select count(*) from public.class_map_points where viewer_id=student and not authored and node_id=point)<>1
    or exists(select from public.class_map_points where node_id=shared_point)
    or has_table_privilege('authenticated','public.class_map_points','select') then
    raise exception 'Unexpected map audience';
  end if;
  select id into strict access_id from public.class_course_access where class_id=room and student_id=student;
  if not exists(select from public.class_issued_micro_progress(student) as proof where proof.source_course_id is null and proof.access_id is not null and available and not started and completed_at is null)
      or exists(select from public.class_issued_micro_progress(outsider))
      or has_function_privilege('authenticated','public.class_issued_micro_progress(uuid)','execute') then
    raise exception 'Incorrect issued Micro access'; end if;
  insert into public.micro_step_attempts(user_id,knowledge_id,path_id,unit_id,step_id,path_revision,
    step_hash,criterion_refs,interaction_type,attempt_number,idempotency_key,outcome,completion_accepted)
    values(student,shared_point,path,unit,step,1,repeat('a',64),'[]','read',1,gen_random_uuid()::text,'observed',true);
  if not exists(select from public.class_issued_micro_progress(student) where source_course_id is null and path_id=path and completed_at is not null)
    then raise exception 'Standalone proof not recognized'; end if;
  update public.micro_learning_paths set revision=2 where id=path;
  update public.micro_steps set content='Changed' where id=step;
  if not exists(select from public.class_issued_micro_progress(student) where source_course_id is null and path_id=path and not available and completed_at is not null)
    then raise exception 'Old version silently changed'; end if;
  if exists(select from public.class_point_readings where student_id=student) then raise exception 'Opening granted reading credit'; end if;
  begin
    perform public.complete_class_point_reading(teacher,access_id,point);
    raise exception 'Another actor could claim reading';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.complete_class_point_reading(student,access_id,shared_point);
    raise exception 'Unconfigured reading accepted';
  exception when insufficient_privilege then null;
  end;
  first_read:=public.complete_class_point_reading(student,access_id,point);
  if (select count(*) from public.visible_class_readings where student_id=student and node_id=point and completed_at=first_read
      and title='Sample point' and length(event_key)=64)<>1
    or has_table_privilege('authenticated','public.visible_class_readings','select') then
    raise exception 'Incorrect reading projection or exposed to browser';
  end if;
  if first_read is distinct from public.complete_class_point_reading(student,access_id,point)
     or (select count(*) from public.class_point_readings where student_id=student)<>1
     or exists(select from public.user_knowledge_states where user_id=student)
     or exists(select from public.class_task_deliveries where student_id=student) then
    raise exception 'Reading retry changed time, knowledge or delivery';
  end if;
  insert into public.teaching_classes(id,teacher_id,name) values(second_room,teacher,'Second class');
  insert into public.teaching_class_members(class_id,student_id) values(second_room,student);
  perform public.publish_class_course(teacher,second_room,course,1,snapshot,'[]','update',array[student],gen_random_uuid(),'{}');
  -- Two consumers of the same frozen workflow require separate editable roots.
  declare
    source public.class_task_deliveries;
    consumer public.class_task_deliveries;
    frozen uuid;
    result uuid;
    selected jsonb;
    first_copy text;
    artifact jsonb:='{"version":1,"workflowId":"sample","revision":1,"pack":{"format":"eduflow.workflow","version":2,
      "root":{"definition":{"nodes":[]}},"children":[]}}';
    contract jsonb:='[
      {"id":"practice","title":"Source","completionCriterion":"submitted","outputContract":{"outputs":[{"id":"work","name":"Work","type":"workflow"}]}},
      {"id":"left","title":"Left","completionCriterion":"submitted","outputContract":{"outputs":[{"id":"work","name":"Work","type":"workflow"}],
        "references":[{"taskId":"practice","outputId":"work","required":true,"input":"workflow"}]}},
      {"id":"right","title":"Right","completionCriterion":"submitted","outputContract":{"outputs":[{"id":"work","name":"Work","type":"workflow"}],
        "references":[{"taskId":"practice","outputId":"work","required":true,"input":"workflow"}]}}
    ]';
  begin
    perform public.publish_class_course(teacher,room,course,1,snapshot,contract,'update',array[student],gen_random_uuid(),
      '{"practice":null,"left":null,"right":null}');
    select d.* into strict source from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
      where d.student_id=student and r.class_id=room and r.task_id='practice';
    perform public.start_class_delivery(student,source.id,source.release_id);
    frozen:=public.save_practice_output(student,source.id,source.release_id,'work',gen_random_uuid(),
      jsonb_build_object('type','workflow','value',artifact));
    selected:=jsonb_build_object('workflow',frozen);
    for consumer in select * from public.visible_class_deliveries where student_id=student and id<>source.id loop
      perform public.start_class_delivery(student,consumer.id,consumer.release_id);
      begin
        perform public.submit_with_practice_outputs(student,consumer.id,consumer.release_id,gen_random_uuid(),artifact,selected);
        raise exception 'Unrelated workflow submitted as this copy';
      exception when serialization_failure then null; end;
      begin
        perform public.save_linked_practice_output(student,consumer.id,consumer.release_id,'work',gen_random_uuid(),
          jsonb_build_object('type','workflow','value',artifact),selected);
        raise exception 'Wrong downstream fork accepted';
      exception when invalid_parameter_value then null; end;
      artifact:=jsonb_set(artifact,'{workflowId}',to_jsonb('linked-'||consumer.id::text||'-'||frozen::text));
      if first_copy=artifact->>'workflowId' then raise exception 'Shared mutable root'; end if;
      first_copy:=artifact->>'workflowId';
      result:=public.save_linked_practice_output(student,consumer.id,consumer.release_id,'work',gen_random_uuid(),
        jsonb_build_object('type','workflow','value',artifact),selected);
      perform public.submit_with_practice_outputs(student,consumer.id,consumer.release_id,gen_random_uuid(),artifact,selected);
    end loop;
    if (select count(*) from private.practice_output_links where source_id=frozen and basis='workflow_copy')<>2
      then raise exception 'Lost fork provenance'; end if;
    raise sqlstate 'ZX003';
  exception when sqlstate 'ZX003' then null;
  end;
  declare
    origin record;
    target record;
    other record;
    first_version uuid;
    second_version uuid;
    combined uuid;
    summary jsonb;
    payload jsonb := '{"type":"text","value":"Sample result"}';
    contract jsonb := '[
      {"id":"practice","title":"Source","completionCriterion":"submitted","outputContract":{"outputs":[{"id":"answer","name":"Answer","type":"text","field":"answer"},{"id":"second","name":"Second","type":"text","field":"second"}]}},
      {"id":"target","title":"Target","completionCriterion":"submitted","mode":"instruction","outputContract":{"outputs":[{"id":"answer","type":"text","field":"answer","name":"Answer"}],"references":[{"taskId":"practice","outputId":"answer","required":true,"input":"answer"}]}}
    ]';
  begin
    if has_function_privilege('authenticated','public.practice_outputs_for(uuid,uuid,uuid,uuid)','execute')
       or has_function_privilege('authenticated','public.course_output_summary(uuid,text,text,uuid,uuid[])','execute')
       or has_function_privilege('anon','public.course_output_summary(uuid,text,text,uuid,uuid[])','execute')
       or not has_function_privilege('service_role','public.course_output_summary(uuid,text,text,uuid,uuid[])','execute')
       or has_table_privilege('service_role','private.practice_output_bodies','select')
       or has_table_privilege('anon','private.practice_outputs','select') then
      raise exception 'Output access bypass';
    end if;
    perform public.publish_class_course(teacher,room,course,1,snapshot,contract,'update',array[student],gen_random_uuid(),'{"practice":null,"target":null}');
    perform public.publish_class_course(teacher,second_room,course,1,snapshot,contract,'update',array[student],gen_random_uuid(),'{"practice":null,"target":null}');
    select d.* into strict origin from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
      where d.student_id=student and r.class_id=room and r.task_id='practice';
    select d.* into strict target from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
      where d.student_id=student and r.class_id=room and r.task_id='target';
    select d.* into strict other from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
      where d.student_id=student and r.class_id=second_room and r.task_id='target';
    perform public.start_class_delivery(student,origin.id,origin.release_id);
    first_version:=public.save_practice_output(student,origin.id,origin.release_id,'answer',request,payload);
    if public.save_practice_output(student,origin.id,origin.release_id,'answer',request,payload) <> first_version then
      raise exception 'Duplicate version on retry';
    end if;
    begin
      perform public.save_practice_output(student,origin.id,origin.release_id,'answer',request,jsonb_set(payload,'{value}','"Changed"'));
      raise exception 'Request id reused';
    exception when serialization_failure then null;
    end;
    perform public.save_practice_output(student,origin.id,origin.release_id,'second',gen_random_uuid(),payload);
    second_version:=public.save_practice_output(student,origin.id,origin.release_id,'answer',gen_random_uuid(),jsonb_set(payload,'{value}','"Updated"'));
    if (select count(*) from private.practice_output_bodies where delivery_id=origin.id)<>2
      or (select count(*) from public.practice_outputs_for(student,target.id,target.release_id))<>2
      or exists(select from public.practice_outputs_for(student,target.id,target.release_id) where body is not null)
      or exists(select from public.practice_outputs_for(teacher,target.id,target.release_id,first_version))
      or exists(select from public.practice_outputs_for(student,other.id,other.release_id,first_version))
      or exists(select from public.practice_outputs_for(student,target.id,origin.release_id,first_version))
      or not exists(select from public.practice_outputs_for(student,target.id,target.release_id,first_version) where body=payload and version=1)
      or exists(select from public.class_task_submissions where delivery_id=origin.id) then
      raise exception 'Snapshot access, deduplication or version isolation failed';
    end if;
    perform public.start_class_delivery(student,target.id,target.release_id);
    combined:=public.save_linked_practice_output(student,target.id,target.release_id,'answer',gen_random_uuid(),
      jsonb_set(payload,'{value}','"Combined Sample result"'),jsonb_build_object('answer',first_version));
    summary:=public.course_output_summary(student,course,'1',access_id,array[origin.id,target.id,other.id]);
    if jsonb_array_length(summary->'versions') is distinct from 4
      or not (summary->'versions' @> jsonb_build_array(
        jsonb_build_object('id',first_version,'version',1,'deliveryId',origin.id,'outputId','answer'),
        jsonb_build_object('id',second_version,'version',2,'deliveryId',origin.id,'outputId','answer'),
        jsonb_build_object('id',combined,'taskId','target','deliveryId',target.id)))
      or summary->'uses' is distinct from jsonb_build_array(
        jsonb_build_object('sourceId',first_version,'targetId',combined,'input','answer','basis','text'))
      or summary::text ~ 'Sample result|Updated|"body"|"digest"|"request_id"'
      or public.course_output_summary(teacher,course,'1',access_id,array[origin.id]) is not null
      or public.course_output_summary(student,course,'2',access_id,array[origin.id]) is not null
      or public.course_output_summary(student,course,'1',
        (select a.id from public.class_course_access a where a.class_id=second_room and a.student_id=student
          and a.course_id=course and a.revision=1),array[origin.id,target.id])
        is distinct from '{"versions":[],"uses":[]}'::jsonb
      or public.course_output_summary(student,course,'1',access_id,array[target.id])->'uses' is distinct from '[]'::jsonb then
      raise exception 'Output summary lost a version, exposed private content or crossed an issue';
    end if;
    if not exists(select from public.class_output_connections(student,access_id)
        where source_delivery=origin.id and target_delivery=target.id and basis='text')
      or exists(select from public.class_output_connections(teacher,access_id))
      or (select count(*) from public.practice_output_trace(student,target.id,target.release_id,combined))<>2
      or exists(select from public.practice_output_trace(teacher,target.id,target.release_id,combined))
      or exists(select from public.practice_output_trace(student,other.id,other.release_id,combined)) then
      raise exception 'Output trace is incomplete or outside authorized scope';
    end if;
    begin
      perform public.submit_with_practice_outputs(student,target.id,target.release_id,request,answer,'{}');
      raise exception 'Missing required input accepted';
    exception when serialization_failure then null;
    end;
    begin
      perform public.submit_with_practice_outputs(student,target.id,target.release_id,request,answer,jsonb_build_object('answer',first_version));
      raise exception 'Unrelated answer accepted as actual use';
    exception when serialization_failure then null;
    end;
    submission_key:=public.submit_with_practice_outputs(student,target.id,target.release_id,request,
      jsonb_set(answer,'{response,text}','"Combined Sample result"'),jsonb_build_object('answer',first_version));
    perform public.revoke_practice_output(student,origin.id,origin.release_id,first_version);
    summary:=public.course_output_summary(student,course,'1',access_id,array[origin.id,target.id]);
    if summary->'uses' is distinct from '[]'::jsonb or jsonb_array_length(summary->'versions') is distinct from 3
      or summary->'versions' @> jsonb_build_array(jsonb_build_object('id',first_version)) then
      raise exception 'Revoked output remained visible in the course summary';
    end if;
    if exists(select from public.class_output_connections(student,access_id))
       or not exists(select from public.submitted_practice_outputs(teacher,submission_key) where body=payload)
       or exists(select from public.submitted_practice_outputs(outsider,submission_key))
       or public.submit_with_practice_outputs(student,target.id,target.release_id,request,
         jsonb_set(answer,'{response,text}','"Combined Sample result"'),jsonb_build_object('answer',first_version))<>submission_key then
      raise exception 'Receipt lost its confirmed input after revocation';
    end if;
    if exists(select from public.practice_outputs_for(student,target.id,target.release_id,first_version))
      or not exists(select from public.practice_outputs_for(student,target.id,target.release_id,second_version) where version=2) then
      raise exception 'Revocation changed another snapshot';
    end if;
    delete from public.teaching_class_members where class_id=room and student_id=student;
    if exists(select from public.practice_outputs_for(student,target.id,target.release_id,second_version))
      or public.course_output_summary(student,course,'1',access_id,array[origin.id,target.id]) is not null then
      raise exception 'Revoked membership still reads outputs';
    end if;
    raise exception using errcode='PT299';
  exception when sqlstate 'PT299' then null;
  end;
  begin
    perform public.publish_class_course(teacher,room,course,1,snapshot,
      jsonb_set(tasks,'{0,mode}','"instruction"'),'update',array[student],gen_random_uuid(),'{"practice":null}');
    select id,release_id into strict delivery_key,release_key from public.visible_class_deliveries where student_id=student;
    perform public.start_class_delivery(student,delivery_key,release_key);
    perform public.start_class_delivery(student,delivery_key,release_key);
    begin
      perform public.submit_class_artifact(student,delivery_key,release_key,gen_random_uuid(), answer || '{"pack":{}}');
      raise exception 'Unexpected answer properties accepted';
    exception when invalid_parameter_value then null;
    end;
    submission_key := public.submit_class_artifact(student,delivery_key,release_key,request,answer);
    if public.submit_class_artifact(student,delivery_key,release_key,request,answer) <> submission_key then
      raise exception 'Repeated submit created another answer';
    end if;
    begin
      perform public.submit_class_artifact(student,delivery_key,release_key,gen_random_uuid(),answer);
      raise exception 'Duplicate answer accepted';
    exception when serialization_failure then null;
    end;
    perform public.review_class_submission(teacher,submission_key,release_key,gen_random_uuid(),'Please revise',
      '[{"index":0,"rubric":"Complete","passed":false,"evidence":"Please revise"}]');
    submission_key := public.submit_class_artifact(student,delivery_key,release_key,gen_random_uuid(),
      jsonb_set(answer,'{response,text}','"Second"'));
    perform public.withdraw_class_submission(student,submission_key,'panel');
    submission_key := public.submit_class_artifact(student,delivery_key,release_key,gen_random_uuid(),
      jsonb_set(answer,'{response,text}','"Third"'));
    perform public.review_class_submission(teacher,submission_key,release_key,gen_random_uuid(),'Reviewed',
      '[{"index":0,"rubric":"Complete","passed":true,"evidence":"Reviewed"}]');
    if (select count(*) from public.class_task_submissions where delivery_id=delivery_key and artifact_digest is not null) <> 3
      or not exists(select from public.class_task_submissions where delivery_id=delivery_key and artifact=answer and status='needs_revision')
      or not exists(select from public.class_task_submissions where delivery_id=delivery_key and withdrawn_at is not null and artifact#>>'{response,text}'='Second') then
      raise exception 'Answer history lost';
    end if;
    raise exception using errcode='PT299';
  exception when sqlstate 'PT299' then null;
  end;
  request := gen_random_uuid();
  for i in 1..2 loop
    perform public.publish_class_course(teacher,room,course,1,snapshot,tasks,'update',array[student],request,'{"practice":null}');
  end loop;
  if (select count(*) from public.class_task_deliveries where student_id=student) <> 1
    or exists(select from public.class_task_releases where class_id=second_room)
    or (select count(*) from public.class_course_access where student_id=student) <> 2 then
    raise exception 'Issuing a task crossed classes or duplicated deliveries';
  end if;
  if (select count(*) from public.visible_class_deliveries where student_id=student) <> 1 then
    raise exception 'Current grant has no delivery';
  end if;
  select id,release_id into strict delivery_key,release_key from public.visible_class_deliveries where student_id=student;
  insert into public.class_task_submissions(delivery_id,request_id,runs,metrics,reviewed_at,artifact)
    values(delivery_key,gen_random_uuid(),'[]','{}',now(),
      '{"version":1,"workflowId":"sample","revision":1,"pack":{"format":"eduflow.workflow","version":2,
        "root":{"definition":{"nodes":[]}},"children":[]}}') returning id into submission_key;
  if public.classwork_latest_receipts(array[delivery_key])#>>'{0,reviewed_at}' is not null then
    raise exception 'An unreviewed submission carried a review timestamp';
  end if;
  begin
    perform public.review_class_submission(student,submission_key,release_key,gen_random_uuid(),'Forged review',
      '[{"index":0,"rubric":"Complete","passed":true,"evidence":"Forged review"}]');
    raise exception 'Non-teacher review allowed';
  exception when insufficient_privilege then null;
  end;
  if exists(select from private.class_review_log where submission_id=submission_key)
    or has_table_privilege('service_role','private.class_review_log','UPDATE')
    or to_regprocedure('public.review_class_submission(uuid,uuid,text,text)') is not null
    or to_regprocedure('public.review_work_and_standards(uuid,uuid,jsonb,jsonb)') is not null
    or to_regprocedure('public.supplement_work_proofs(uuid,uuid,uuid,jsonb)') is not null
    or not has_function_privilege('service_role','public.review_class_submission(uuid,uuid,uuid,uuid,text,jsonb)','EXECUTE')
    or exists(select from unnest(array['anon','authenticated']) browser where
      has_function_privilege(browser,'public.review_class_submission(uuid,uuid,uuid,uuid,text,jsonb)','EXECUTE')
      or has_function_privilege(browser,'public.class_review_details(uuid,uuid)','EXECUTE')) then
    raise exception 'Review log boundary failed';
  end if;
  perform public.review_class_submission(teacher,submission_key,release_key,gen_random_uuid(),'Sample review',
      '[{"index":0,"rubric":"Complete","passed":true,"evidence":"Sample review"}]');
  if not exists(select from private.class_review_log l
      join public.class_task_submissions s on s.id=l.submission_id
      join public.class_task_deliveries d on d.id=s.delivery_id
      join public.class_task_releases r on r.id=d.release_id
      where l.submission_id=submission_key and l.reviewer_id=teacher and l.release_id=r.id
        and l.decision=s.status and l.feedback=s.feedback and l.reviewed_at=s.reviewed_at
        and l.judgments='[{"index":0,"rubric":"Complete","passed":true,"evidence":"Sample review"}]'::jsonb
        and public.class_review_details(student,submission_key)=l.judgments
        and public.class_review_details(teacher,submission_key)=l.judgments
        and l.criteria->'acceptanceCriteria' is not distinct from nullif(r.requirements->'acceptanceCriteria','null'::jsonb)) then
    raise exception 'Missing original review context';
  end if;
  declare
    successor uuid:=gen_random_uuid();
    proposal jsonb;
  begin
    insert into auth.users(id) values(successor);
    insert into public.profiles(id,role) values(successor,'teacher');
    update public.profiles set role='student' where id=teacher;
    if not exists(select from public.courses where id=course and lifecycle='archived')
      or exists(select from public.class_course_access where course_id=course)
      or exists(select from public.class_draft_map_points where course_id=course)
      or has_function_privilege('service_role','private.confirm_class_transfer(jsonb,boolean)','execute')
      or has_table_privilege('authenticated','public.course_authoring_drafts','insert,update,delete')
      then raise exception 'Teacher suspension did not freeze access'; end if;
    begin
      perform private.class_transfer_preview(course,student);
      raise exception 'Student could take over course';
    exception when insufficient_privilege then null;
    end;
    proposal:=private.class_transfer_preview(course,successor);
    begin
      perform private.confirm_class_transfer(proposal,false);
      raise exception 'Unconfirmed transfer applied';
    exception when insufficient_privilege then null;
    end;
    begin
      update public.courses set title='Changed after preview' where id=course;
      perform private.confirm_class_transfer(proposal,true);
      raise exception 'Stale transfer applied';
    exception when serialization_failure then null;
    end;
    perform private.confirm_class_transfer(proposal,true);
    if (select count(*) from private.class_maintenance_log where course_id=course and previous_author=teacher)<>2
      or not exists(select from public.courses where id=course and lifecycle='archived' and author_user_id=successor)
      or not exists(select from public.course_authoring_drafts where course_id=course and author_user_id=successor)
      or not exists(select from public.knowledge_nodes where id=point and scope='user' and owner_id=successor::text)
      or not exists(select from public.knowledge_node_revisions where node_id=point and created_by=teacher::text)
      or exists(select from public.teaching_classes where teacher_id=successor)
      or not exists(select from public.class_task_submissions where id=submission_key and feedback='Sample review')
      then raise exception 'Incorrect transfer, attribution or grading access'; end if;
    raise sqlstate 'ZX003';
  exception when sqlstate 'ZX003' then null;
  end;
  begin
    update public.courses set lifecycle='archived' where id=course;
    if exists(select from public.class_course_access where course_id=course)
      or exists(select from public.visible_class_deliveries where id=delivery_key)
      or exists(select from public.visible_class_readings where student_id=student and course_id=course)
      or exists(select from public.class_map_points where course_id=course)
      or not exists(select from public.class_task_submissions where id=submission_key and feedback='Sample review')
      or not exists(select from public.class_point_readings where student_id=student and course_id=course) then
      raise exception 'Archive leaked teaching access or destroyed historical data';
    end if;
    begin
      update public.class_task_deliveries set started_at=now() where id=delivery_key;
      raise exception 'Archived course accepted start';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.class_course_access(class_id,student_id,course_id,revision) values(room,student,course,1);
      raise exception 'Archived course granted new access';
    exception when insufficient_privilege then null;
    end;
    update public.courses set lifecycle='draft' where id=course;
    if exists(select from public.visible_class_deliveries where id=delivery_key) then
      raise exception 'Reopening a draft republished an archived edition';
    end if;
    raise sqlstate 'ZX002';
  exception when sqlstate 'ZX002' then null;
  end;
  if public.classwork_latest_receipts(array[delivery_key])#>>'{0,reviewed_at}' is null then
    raise exception 'Review timestamp was not projected';
  end if;
  begin
    update public.course_authoring_drafts set revision=2,
      payload=jsonb_set(payload,'{state,learningNotes}',jsonb_build_object(point,'Second reading')) where course_id=course;
    if not exists(select from public.class_draft_map_points where viewer_id=teacher and node_id=point and description='Second reading')
      or exists(select from public.class_map_points where viewer_id=student and description='Second reading') then
      raise exception 'Draft changes crossed the publication boundary';
    end if;
    for i in 1..2 loop
      perform public.publish_class_course(teacher,room,course,2,
        jsonb_set(snapshot,'{chapters,0,nodes,0,content}','"Second reading"'),'[]','update',array[student],request,'{}');
    end loop;
    if not exists(select from public.class_issued_micro_progress(student) p join public.class_course_access a on a.id=p.access_id
        where p.source_course_id is null and a.class_id=room and a.revision=2 and p.path_id=path and p.path_revision=1 and not p.available and p.completed_at is not null)
      then raise exception 'Unrelated reissue changed the approved path'; end if;
    if (select count(*) from public.knowledge_node_revisions where node_id=point)<>2
      or not exists(select from public.class_course_point_positions p join public.knowledge_node_revisions v
        on v.id=p.node_revision_id where p.course_id=course and p.revision=1 and v.description='Sample reading')
      or not exists(select from public.class_course_point_positions p join public.knowledge_node_revisions v
        on v.id=p.node_revision_id where p.course_id=course and p.revision=2 and v.description='Second reading')
      or exists(select from public.class_point_readings where student_id=student and revision=2) then
      raise exception 'Private revision mutated history, duplicated identity or inherited reading';
    end if;
    if not exists(select from public.class_map_points where viewer_id=student and class_id=second_room and revision=1 and description='Sample reading')
      or not exists(select from public.class_map_points where viewer_id=student and class_id=room and revision=2 and description='Second reading')
      or exists(select from public.class_map_points where viewer_id=student and class_id=room and revision=1) then
      raise exception 'Map context inherited another classroom revision';
    end if;
    perform public.save_course_draft(teacher,course,2,(select jsonb_set(payload,
      array['state','pointReferences',shared_point,'revisionId'],to_jsonb(shared_point||':r2'))
      from public.course_authoring_drafts where course_id=course));
    perform public.publish_class_course(teacher,room,course,3,
      jsonb_set(jsonb_set(snapshot,'{chapters,0,nodes,0,content}','"Second reading"'),
        '{chapters,0,nodes,1}',shared_item||jsonb_build_object('revisionId',shared_point||':r2','content',E'New\n\nAddition')),
      '[]','update',array[student],gen_random_uuid(),'{}');
    if not exists(select from public.class_issued_micro_progress(student) p join public.class_course_access a on a.id=p.access_id
        where p.source_course_id is null and a.class_id=room and a.revision=3 and p.path_id=path and p.path_revision=2 and p.available and p.completed_at is null)
      then raise exception 'Edited step inherited credit'; end if;
    if not exists(select from public.class_issued_micro_progress(student) p join public.class_course_access a on a.id=p.access_id
        where p.source_course_id is null and a.class_id=second_room and a.revision=1 and p.path_id=path and p.path_revision=1 and not p.available and p.completed_at is not null)
      then raise exception 'Upgrading the first class changed the second'; end if;
    raise sqlstate 'P8001';
  exception when sqlstate 'P8001' then null;
  end;
  delete from public.teaching_class_members where class_id=room and student_id=student;
  if exists(select from public.class_course_access where class_id=room) then raise exception 'Access survived withdrawal'; end if;
  if exists(select from public.visible_class_readings where student_id=student and completed_at=first_read)
    or not exists(select from public.class_point_readings where student_id=student and completed_at=first_read)
    then raise exception 'Withdrawal leaked reading or removed historical fact'; end if;
  if not exists(select from public.class_course_access where class_id=second_room) then raise exception 'Unrelated grant revoked'; end if;
  insert into public.teaching_class_members(class_id,student_id) values(room,student);
  begin
    perform public.complete_class_point_reading(student,access_id,point);
    raise exception 'Expired access still grants reading';
  exception when insufficient_privilege then null;
  end;
  if exists(select from public.class_point_audience where class_id=room)
    or not exists(select from public.class_point_audience where class_id=second_room and teacher_id=teacher
      and node_id=point and visible_count=1) then raise exception 'Incorrect map audience after exit'; end if;
  if exists(select from public.class_map_points where viewer_id=student and class_id=room)
     or not exists(select from public.class_map_points where viewer_id=student and class_id=second_room) then
    raise exception 'Withdrawal mixed map scopes';
  end if;
  if exists(select from public.visible_class_deliveries where student_id=student)
    or not exists(select from public.class_task_deliveries where student_id=student) then
    raise exception 'Rejoining revived an expired grant or erased history';
  end if;
  if (select assigned from public.classwork_navigation(student))<>0 then
    raise exception 'Expired task still counted by navigation'; end if;
  select id,release_id into strict delivery_key,release_key from public.class_task_deliveries where student_id=student;
  begin
    perform public.start_class_delivery(student,delivery_key,release_key);
    raise exception 'Rejoining restored write access to a stale delivery';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.withdraw_class_submission(student,submission_key,'panel');
    raise exception 'Rejoining restored withdrawal rights';
  exception when insufficient_privilege then null;
  end;
  -- Retain one verified copy for the scratch backup and restore rehearsal.
  if current_setting('eduflow.rehearse_copy',true)='on' then
    update public.course_authoring_drafts set payload=jsonb_set(payload,'{state,pointReferences}',
      jsonb_build_object(shared_point,jsonb_build_object('revisionId',shared_point||':r1'))) where course_id=course;
    update public.course_authoring_drafts set payload=jsonb_insert(payload,'{state,addedKnowledgeCandidates,1}',candidate)
      where course_id=course;
  end if;
end $$;
rollback;
