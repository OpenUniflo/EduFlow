\set ON_ERROR_STOP on
begin;
do $$
declare
  learner uuid:=gen_random_uuid();
  point text:='point-'||learner;
  parent text:='parent-'||learner;
  path text:='learn-'||learner;
  unit text:='unit-'||learner;
  step text:='step-'||learner;
  accepted uuid:=gen_random_uuid();
  original uuid:=gen_random_uuid();
begin
  if exists(select from unnest(array['anon','authenticated','service_role']) r
    where has_table_privilege(r,'private.micro_revision_proofs','select,insert,update,delete')
       or has_table_privilege(r,'private.micro_progress_review','select')) then raise exception 'Proof exposed'; end if;
  insert into auth.users(id) values(learner);
  insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
    values(point,'Sample','','conceptual','[]','global','[]',point||':r1','active');
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(point||':r1',point,1,'Sample','','conceptual','[]',learner::text,'Sample');
  insert into public.micro_learning_paths(id,knowledge_id,scope,title,mode,estimated_minutes,status,revision)
    values(path,point,'global','Learn','learn',1,'published',1);
  insert into public.micro_units(id,path_id,title,position,estimated_minutes) values(unit,path,'Unit',1,1);
  insert into public.micro_steps(id,unit_id,position,kind,title,content) values(step,unit,1,'explanation','Step','First');
  insert into public.knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
    values(parent,'Earlier','','conceptual','[]','global','[]',parent||':r1','active');
  insert into public.knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
    values(parent||':r1',parent,1,'Earlier','','conceptual','[]',learner::text,'Sample');
  insert into public.knowledge_edges(id,source_node_id,target_node_id,relation,prerequisite_strength,reason)
    values('edge-'||learner,parent,point,'prerequisite','hard','Sample');
  begin
    perform public.start_micro_for_route_v2(learner,path,null,null,null);
    raise exception 'Map entry skipped prerequisite';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.micro_step_attempts(id,user_id,knowledge_id,path_id,unit_id,step_id,path_revision,
      step_hash,criterion_refs,interaction_type,attempt_number,idempotency_key,outcome,completion_accepted)
      values(accepted,learner,point,path,unit,step,1,repeat('a',64),'[]','read',1,accepted::text,'observed',true);
    raise exception 'Direct attempt skipped prerequisite';
  exception when insufficient_privilege then null;
  end;
  if exists(select from public.user_micro_path_progress where user_id=learner)
    or exists(select from public.user_knowledge_states where user_id=learner) then raise exception 'Blocked start wrote progress'; end if;
  perform public.raise_user_knowledge_state(learner,parent,'learned');
  perform public.start_micro_for_route_v2(learner,path,null,null,null);
  if not exists(select from public.user_micro_path_progress where user_id=learner and path_id=path)
    or exists(select from public.user_course_states where user_id=learner) then raise exception 'Invalid standalone start'; end if;
  insert into public.micro_step_attempts(id,user_id,knowledge_id,path_id,unit_id,step_id,path_revision,
    step_hash,criterion_refs,interaction_type,attempt_number,idempotency_key,outcome,completion_accepted)
    values(accepted,learner,point,path,unit,step,1,repeat('a',64),'[]','read',1,accepted::text,'observed',true),
          (original,learner,point,path,unit,step,1,repeat('a',64),'[]','read',2,original::text,'observed',true);
  -- Simulate a retained legacy attempt with no original body proof.
  delete from private.micro_revision_proofs where attempt_id=original;
  if not exists(select from private.micro_progress_review where attempt_id=original and decision='unverified')
    or not exists(select from private.micro_progress_review where attempt_id=accepted and decision='exact') then
    raise exception 'Missing revision was credited or exact result lost'; end if;
  update public.micro_learning_paths set revision=2,estimated_minutes=2 where id=path;
  if not exists(select from private.micro_progress_review where attempt_id=accepted and decision='compatible') then
    raise exception 'Stable step lost after revision change'; end if;
  update public.micro_steps set content='Second' where id=step;
  if not exists(select from private.micro_progress_review where attempt_id=accepted and decision='changed') then
    raise exception 'Changed body inherited credit'; end if;
  update public.micro_steps set content='First' where id=step;
  update public.micro_units set required=not required where id=unit;
  if not exists(select from private.micro_progress_review where attempt_id=accepted and decision='changed') then
    raise exception 'Changed condition inherited credit'; end if;
  update public.micro_learning_paths set status='archived' where id=path;
  if not exists(select from private.micro_progress_review where attempt_id=accepted and decision='unavailable') then
    raise exception 'Archived path kept credit'; end if;
end $$;
rollback;
