-- Run inside a transaction; caller must ROLLBACK. Authorized test owner only.
do $$
declare
 fixture jsonb:=nullif(current_setting('eduflow.practice_fixture',true),'')::jsonb;
 actor uuid; course text:='enterprise-vietnam-supply-collaboration'; route uuid;
 target text; prior_state text; work jsonb; item record; chosen edge_action_runs; submitted record; duplicated record;
 prior uuid; quality text; issued text; before_uks text; after_uks text; before_history integer;
 expected text; tested integer:=0; micro record; micro_step_row record; path_nodes text[]; micro_before text; micro_after text;
begin
 if fixture is null then
   select id into strict actor from auth.users where email='project-capability-a@eduflow.test';
 else
   if current_database()!~'^eduflow_session_[a-f0-9]{32}$' then raise exception 'Requires disposable session'; end if;
   actor:=(fixture->>'learner')::uuid;
   course:=fixture->>'course';
 end if;
 select active_version_id into strict route from personal_course_routes where user_id=actor and course_id=course;
 select count(*) into before_history from personal_course_route_versions where user_id=actor;
 select coalesce(e.revision,c.revision) into strict issued from public.courses c
 left join public.platform_course_editions(actor,array[course]) e on e.course_id=c.id where c.id=course;
 perform public.record_course_activity(actor,course,issued,'join',p_activity_version=>coalesce((
   select coalesce(activity_version::text,'initial') from user_course_states
   where user_id=actor and course_id=course),'none'));
 -- Only existing adopted Actions, original factual Edges and genuine learned sources.
 for item in select a.id as action_id,a.updated_at as action_version,b.id as binding_id,b.updated_at as binding_version,coalesce(t.experience->>'type','answer') as form
   from personal_course_route_versions v cross join lateral jsonb_array_elements(v.snapshot->'executionSteps') step
   join knowledge_edge_actions a on a.id=(step->>'actionId')::uuid and a.type='practice_task' and a.status='active'
   join course_action_bindings b on b.action_id=a.id and b.course_id=course and b.available
   join public.practice_tasks(actor,course) t on t.course_id=course and t.id=b.assignment_id
   where v.id=route order by (step->>'order')::int
 loop
   begin
     perform require_action_execution_conditions(actor,course,item.action_id,item.binding_id);
     exit;
   exception when others then item.action_id:=null;
   end;
 end loop;
 if item.action_id is null then raise exception 'No ready real adopted Practice Action';end if;
 work:=case when item.form='code' then jsonb_build_object('kind','code','submissionMode','conversation','code','function example() { return 1; }')
   else jsonb_build_object('kind','answer','submissionMode','conversation','text','Test decision and justification') end;
 foreach quality in array array['failed','pending','passed'] loop
   select * into chosen from select_route_action_v3(actor,course,item.action_id,gen_random_uuid(),item.action_version,item.binding_version,route,null,prior);
   target:=chosen.execution_snapshot->>'targetId';
   select status into prior_state from user_knowledge_states where user_id=actor and node_id=target;
   begin
     perform transition_route_action_v3(actor,chosen.id,'start',route);
     raise exception 'Transition bypassed the atomic practice start';
   exception when sqlstate 'PT409' then null;
   end;
   chosen:=start_practice(actor,course,chosen.assignment_id,null,issued,chosen.id,route);
   if chosen.status is distinct from 'in_progress' or (select status from user_knowledge_states where user_id=actor and node_id=target)
      is distinct from (case when prior_state='mastered' then 'mastered' else 'practicing' end)
     then raise exception 'Practice entry did not preserve the central state policy'; end if;
   if tested=0 then select md5(coalesce(jsonb_agg(s order by s.node_id)::text,'')) into before_uks from user_knowledge_states s where user_id=actor; end if;
   select * into submitted from record_conversation_action_assignment_attempt(actor,chosen.id,'practice-semantics-'||quality,work,quality,case when quality='passed' then 1 else 0 end,jsonb_build_object('code','test','message','Formal '||quality||' feedback'),'rule',issued);
   select * into chosen from edge_action_runs where id=chosen.id;
   if chosen.status<>'completed' or chosen.completed_at is null or chosen.assignment_attempt_id<>submitted.attempt_id then raise exception 'Submission did not complete % Run',quality;end if;
   select * into duplicated from record_conversation_action_assignment_attempt(actor,chosen.id,'practice-semantics-'||quality,work,quality,0,'{}','rule',issued);
   if not duplicated.duplicate or duplicated.attempt_id<>submitted.attempt_id then raise exception 'Submission not idempotent';end if;
   begin
     perform record_conversation_action_assignment_attempt(actor,chosen.id,'different-key-'||quality,work || jsonb_build_object('text','A different response'),quality,0,'{}','rule',issued);
     raise exception 'Completed Run reopened';
   exception when check_violation then null;
   end;
   if prior is not null and (select status from edge_action_runs where id=prior)<>'completed' then raise exception 'Old Run overwritten';end if;
   prior:=chosen.id;tested:=tested+1;
 end loop;
 select md5(coalesce(jsonb_agg(s order by s.node_id)::text,'')) into after_uks from user_knowledge_states s where user_id=actor;
 if before_uks<>after_uks then raise exception 'Practice submission changed entry UKS';end if;
 if (select count(*) from personal_course_route_versions where user_id=actor)<>before_history then raise exception 'Practice wrote Route history';end if;
 -- Existing published Micro progress remains usable, but does not create capability state.
 select array_agg(value) into path_nodes from personal_course_route_versions v,jsonb_array_elements_text(v.snapshot->'selectedNodeIds') value where v.id=route;
 -- A SQL-only exercise can observe instruction steps, not judge an interaction.
 for micro in select p.id,p.course_id,p.knowledge_id,p.revision from micro_learning_paths p
   where (fixture is null or p.id=fixture->>'path') and p.status='published' and p.knowledge_id=any(path_nodes)
   and (p.course_id=course or p.scope='global' and p.course_id is null)
   and exists(select from micro_units u join micro_steps s on s.unit_id=u.id where u.path_id=p.id)
   and not exists(select from micro_units u join micro_steps s on s.unit_id=u.id
      where u.path_id=p.id and s.interaction is not null)
   order by p.id loop
   begin
     perform assert_personal_route_micro_v2(actor,course,micro.knowledge_id,route,path_nodes);exit;
   exception when others then micro.id:=null;
   end;
 end loop;
 if micro.id is null then raise exception 'No eligible real Micro for authority regression';end if;
 select status into micro_before from user_knowledge_states where user_id=actor and node_id=micro.knowledge_id;
 perform start_micro_for_route_v2(actor,micro.id,course,route,path_nodes);
 for micro_step_row in select s.id,s.unit_id,s.kind from micro_steps s join micro_units u on u.id=s.unit_id where u.path_id=micro.id order by u.position,s.position,s.id loop
   -- Same key order as learningDataHash({ interaction, kind, revision }).
   expected:=format('{"interaction":null,"kind":%s,"revision":%s}',to_json(micro_step_row.kind),micro.revision);
   perform record_micro_step_attempt_v2(actor,micro.id,micro_step_row.unit_id,micro_step_row.id,course,
     gen_random_uuid()::text,null,true,'observed',
     coalesce(fixture->>'stepHash',encode(sha256(convert_to(expected,'UTF8')),'hex')),
     100,null,coalesce(fixture->'step',expected::jsonb),path_nodes,route);
   if fixture is not null and not exists(select from micro_step_attempts
       where user_id=actor and step_id=micro_step_row.id and completion_accepted) then
     raise exception 'Expected a verified explanation step';end if;
 end loop;
 if not exists(select 1 from user_micro_path_progress where user_id=actor and path_id=micro.id and status='completed') then raise exception 'Micro progress broken';end if;
 select status into micro_after from user_knowledge_states where user_id=actor and node_id=micro.knowledge_id;
 if micro_after is null or micro_after not in ('learning','learned','practicing','mastered') then raise exception 'Micro did not raise state to at least learning';end if;
 if micro_before is not null and array_position(array['explore','learning','learned','practicing','mastered'],micro_after)
   < array_position(array['explore','learning','learned','practicing','mastered'],micro_before) then raise exception 'Micro downgraded % to %',micro_before,micro_after;end if;
 if micro_before is distinct from 'mastered' and micro_after='mastered' then raise exception 'Micro manufactured mastery';end if;
 raise notice 'PASS: % outcomes completed, atomic practice entry, duplicate stable, completed Run closed, repeat history, Micro state monotonic, Route unchanged',tested;
end $$;
