-- Transaction-only fixtures. Run on Local Supabase after the committed migrations.
begin;
create function pg_temp.reject_frontier(statement text) returns void language plpgsql as $$
begin
 begin execute statement; exception when sqlstate 'PT409' or check_violation then return;end;
 raise exception 'Expected frontier rejection: %',statement;
end $$;
-- Verify the same graph both with non-credit observation runs (the action
-- group must be complete for propagation) and with genuine practice entry
-- (practicing already satisfies the target, but cannot complete a sibling).
create function pg_temp.finish_frontier_observation(u uuid,c text,v uuid,execution uuid)
returns void language plpgsql as $$
declare path_ref text;
begin
 select micro_path_id into strict path_ref from edge_action_runs where id=execution and user_id=u and course_id=c;
 perform start_micro_for_route_v2(u,path_ref,c,v,array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E']);
 perform record_action_micro_step(u,path_ref,path_ref||'-unit',path_ref||'-step',c,
   'observe-'||execution::text,'{}',true,'observed',repeat('a',64),1,null,
   '{"interaction":null,"kind":"explanation","revision":1}',array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E'],v,execution);
 if not exists(select from edge_action_runs done join micro_step_attempts a on a.action_run_id=done.id
   where done.id=execution and done.status='completed' and a.step_id=path_ref||'-step' and a.completion_accepted)
 then raise exception 'Missing completion for the exact Micro execution'; end if;
end $$;
do $$
declare u uuid;c text;practice boolean;path_ref text;v uuid;steps jsonb;reordered jsonb;r edge_action_runs;run_first uuid;run_parallel uuid;before_uks jsonb;after_uks jsonb;i integer;actions uuid[];bindings uuid[];
begin
 select id into strict u from auth.users order by id limit 1;

 insert into knowledge_nodes(id,title,description,node_type,scope,current_revision_id,status)
   select n,n,'Local route fixture','conceptual','global',n||':r1','active' from unnest(array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E','frontier-F']) n;
 insert into knowledge_node_revisions(id,node_id,version,title,description,node_type)
   select current_revision_id,id,1,title,description,node_type from knowledge_nodes where id=any(array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E','frontier-F']);
 insert into knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength,associative_strength) values
 ('frontier-ab','frontier-A','frontier-B','prerequisite','Test real dependency','hard',null),
 ('frontier-cb','frontier-C','frontier-B','prerequisite','Test hard conjunction','hard',null),
 ('frontier-bd','frontier-B','frontier-D','enables','Test downstream',null,.5),
 ('frontier-ae','frontier-A','frontier-E','enables','Independent optional branch',null,.5);
 insert into user_knowledge_states(user_id,node_id,status,mastery_origin) values(u,'frontier-A','learned','direct'),(u,'frontier-C','learned','direct');
 select coalesce(jsonb_agg(to_jsonb(s) order by s.node_id),'[]') into before_uks from user_knowledge_states s where user_id=u and s.node_id not in ('frontier-B','frontier-E');
 foreach practice in array array[false,true] loop
 c:=case when practice then 'acceptance-frontier-local' else 'acceptance-frontier-observations' end;
 insert into courses(id,title,description,revision,course_type,lifecycle,target_outcome) values(c,'Local frontier RPC test','Rollback-only fixture','test','standard','published','Reach B/D/E');
 insert into user_course_states(user_id,course_id) values(u,c);
 steps:='[]';actions:='{}';bindings:='{}';
 for i in 1..5 loop
  actions:=array_append(actions,gen_random_uuid());bindings:=array_append(bindings,gen_random_uuid());
  insert into course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,experience) values(c,'task-'||i,i,'Submit work '||i,'Actual task','[]','Artifact','[]','instruction','{"type":"answer"}');
  insert into assignment_coverages(course_id,id,assignment_id,node_id,role) values(c,'coverage-'||i,'task-'||i,case when i<=3 then 'frontier-B' when i=4 then 'frontier-D' else 'frontier-E' end,'practice');
  insert into knowledge_edge_actions(id,edge_id,type,title,description,estimated_minutes,difficulty,expected_evidence) values(actions[i],case when i<=2 then 'frontier-ab' when i=3 then 'frontier-cb' when i=4 then 'frontier-bd' else 'frontier-ae' end,case when practice then 'practice_task' else 'micro_learning' end,'Action '||i,'Transaction test',5,1,'Artifact');
  if practice then
    insert into course_action_bindings(id,course_id,action_id,assignment_id,available) values(bindings[i],c,actions[i],'task-'||i,true);
  else
   path_ref:='frontier-observation-'||i;
 -- A non-required Learn path has its own required unit. Completing its
 -- Run alone does not supply the shared knowledge credit.
 insert into micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,estimated_minutes,required,status)
   values(path_ref,case when i<=3 then 'frontier-B' when i=4 then 'frontier-D' else 'frontier-E' end,c,'course','Optional route observation','learn',1,false,'published');
 insert into micro_units(id,path_id,title,position,estimated_minutes,required)
   values(path_ref||'-unit',path_ref,'Observe',0,1,true);
 insert into micro_steps(id,unit_id,position,kind,title,content)
   values(path_ref||'-step',path_ref||'-unit',0,'explanation','Observation','Review this route example.');
   insert into course_action_bindings(id,course_id,action_id,micro_path_id,available) values(bindings[i],c,actions[i],path_ref,true);
  end if;
  steps:=steps||jsonb_build_array(jsonb_build_object('edgeId',case when i<=2 then 'frontier-ab' when i=3 then 'frontier-cb' when i=4 then 'frontier-bd' else 'frontier-ae' end,'actionId',actions[i],'sourceNodeId',case when i<=2 or i=5 then 'frontier-A' when i=3 then 'frontier-C' else 'frontier-B' end,'targetNodeId',case when i<=3 then 'frontier-B' when i=4 then 'frontier-D' else 'frontier-E' end,'order',i-1));
 end loop;

 v:=(adopt_personal_course_route(u,c,null,'initial','{}','{}',jsonb_build_object('valid',true,'selectedNodeIds',to_jsonb(array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E']),'prerequisiteEdges',jsonb_build_array(jsonb_build_object('id','frontier-ab','source','frontier-A','target','frontier-B','strength','hard'),jsonb_build_object('id','frontier-cb','source','frontier-C','target','frontier-B','strength','hard')),'executionSteps',steps),'test')->>'id')::uuid;
 perform assert_route_action_choice(u,c,actions[1],v,false);
 perform assert_route_action_choice(u,c,actions[3],v,false);
 perform assert_route_action_choice(u,c,actions[5],v,false);
 perform pg_temp.reject_frontier(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,actions[2],v));
 perform pg_temp.reject_frontier(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,actions[4],v));
 if not practice then
  -- UKS satisfies progression, never fabricates an incoming completed Run.
 insert into user_knowledge_states(user_id,node_id,status,mastery_origin) values(u,'frontier-B','learned','direct');
 perform assert_route_action_choice(u,c,actions[4],v,false);
 if exists(select 1 from edge_action_runs where user_id=u and course_id=c) then raise exception 'Satisfaction fabricated Run';end if;
 perform pg_temp.reject_frontier(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,actions[2],v));
 delete from user_knowledge_states where user_id=u and node_id='frontier-B';
 end if;
 -- Independent groups may both be active, in any display order.
 r:=select_route_action_v3(u,c,actions[3],gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=actions[3]),(select updated_at from course_action_bindings where id=bindings[3]),v);
 if practice then r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 else r:=transition_route_action_v3(u,r.id,'start',v);end if; run_parallel:=r.id;
 r:=select_route_action_v3(u,c,actions[1],gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=actions[1]),(select updated_at from course_action_bindings where id=bindings[1]),v);
 if practice then r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 else r:=transition_route_action_v3(u,r.id,'start',v);end if; run_first:=r.id;
 if (select count(*) from edge_action_runs where user_id=u and course_id=c and status='in_progress')<>2 then raise exception 'Independent active runs serialized';end if;
 reordered:=jsonb_build_array((steps->2)||'{"order":0}',(steps->0)||'{"order":1}',(steps->1)||'{"order":2}',steps->3,steps->4);
 v:=(adopt_personal_course_route(u,c,v,'adjustment','{}','{}',jsonb_build_object('valid',true,'selectedNodeIds',to_jsonb(array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E']),'prerequisiteEdges',jsonb_build_array(jsonb_build_object('id','frontier-ab','source','frontier-A','target','frontier-B','strength','hard'),jsonb_build_object('id','frontier-cb','source','frontier-C','target','frontier-B','strength','hard')),'executionSteps',reordered),'test')->>'id')::uuid;
 perform pg_temp.reject_frontier(format('select adopt_personal_course_route(%L,%L,%L,''adjustment'',''{}'',''{}'',%L::jsonb,''test'')',u,c,v,jsonb_build_object('valid',true,'selectedNodeIds',to_jsonb(array['frontier-A','frontier-B','frontier-C','frontier-D','frontier-E']),'prerequisiteEdges',jsonb_build_array(jsonb_build_object('id','frontier-ab','source','frontier-A','target','frontier-B','strength','hard'),jsonb_build_object('id','frontier-cb','source','frontier-C','target','frontier-B','strength','hard')),'executionSteps',jsonb_build_array((steps->1)||'{"order":0}',(steps->0)||'{"order":1}',(steps->2)||'{"order":2}',steps->3,steps->4))));
 if practice then
   perform record_conversation_action_assignment_attempt(u,run_parallel,'parallel','{"kind":"answer","submissionMode":"conversation","text":"Independent work"}','pending',null,'{}','manual',(select revision from public.courses where id=c));
 else perform pg_temp.finish_frontier_observation(u,c,v,run_parallel);end if;
 if practice then
  if (select status from user_knowledge_states where user_id=u and node_id='frontier-B') is distinct from 'practicing'
   then raise exception 'Expected % to be practicing','frontier-B';end if;
  if not('frontier-B'=any(route_execution_reachable_nodes(u,c))) or not exists(select from edge_action_runs
     where id=run_first and status='in_progress') then raise exception 'Expected acquired B with independent work still open';end if;
 else
  if 'frontier-B'=any(route_execution_reachable_nodes(u,c)) then raise exception 'Hard conjunction bypassed';end if;
 end if;
 if practice then
   perform record_conversation_action_assignment_attempt(u,run_first,'first-submit','{"kind":"answer","submissionMode":"conversation","text":"First work"}','failed',null,'{}','manual',(select revision from public.courses where id=c));
 else perform pg_temp.finish_frontier_observation(u,c,v,run_first);end if;
 if exists(select from edge_action_runs where user_id=u and course_id=c and action_id=actions[2])
   then raise exception 'A later run was fabricated'; end if;
 if not practice then
  if 'frontier-B'=any(route_execution_reachable_nodes(u,c)) then raise exception 'Partial same-Edge group reached target';end if;
 end if;
 r:=select_route_action_v3(u,c,actions[2],gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=actions[2]),(select updated_at from course_action_bindings where id=bindings[2]),v);
 if practice then r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 else r:=transition_route_action_v3(u,r.id,'start',v);end if;
 if practice then
   perform record_conversation_action_assignment_attempt(u,r.id,'second-submit','{"kind":"answer","submissionMode":"conversation","text":"Second work"}','pending',null,'{}','manual',(select revision from public.courses where id=c));
 else perform pg_temp.finish_frontier_observation(u,c,v,r.id);end if;
 if not('frontier-B'=any(route_execution_reachable_nodes(u,c))) then raise exception 'All hard groups failed to propagate';end if;
 if not practice then
  update knowledge_edges set lifecycle_status='deprecated' where id='frontier-ab';
 if 'frontier-B'=any(route_execution_reachable_nodes(u,c)) then raise exception 'Archived selected hard group dropped from conjunction';end if;
 update knowledge_edges set lifecycle_status='active' where id='frontier-ab';
 end if;
 perform assert_route_action_choice(u,c,actions[4],v,false);
 -- A performed independent late group propagates despite an unfinished earlier one.
 r:=select_route_action_v3(u,c,actions[5],gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=actions[5]),(select updated_at from course_action_bindings where id=bindings[5]),v);
 if practice then r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 else r:=transition_route_action_v3(u,r.id,'start',v);end if;
 if practice then
   perform record_conversation_action_assignment_attempt(u,r.id,'optional','{"kind":"answer","submissionMode":"conversation","text":"Independent optional work"}','pending',null,'{}','manual',(select revision from public.courses where id=c));
 else perform pg_temp.finish_frontier_observation(u,c,v,r.id);end if;
 if not('frontier-E'=any(route_execution_reachable_nodes(u,c))) then raise exception 'Global prefix still gates propagation';end if;
 if (select count(*) from edge_action_runs where user_id=u and course_id=c and status='completed')<>4
   then raise exception 'Missing concrete Run completion';end if;
 if practice then
  if (select status from user_knowledge_states where user_id=u and node_id='frontier-E') is distinct from 'practicing'
   then raise exception 'Expected % to be practicing','frontier-E';end if;
  if (select count(*) from edge_action_runs r0 join performance_results p on p.attempt_id=r0.assignment_attempt_id
      where r0.user_id=u and r0.course_id=c and p.outcome=case when r0.id=run_first then 'failed' else 'pending' end)<>4
    then raise exception 'Wrong or missing practice outcome';end if;
 else
  if (select status from user_knowledge_states where user_id=u and node_id='frontier-B') is distinct from 'learning'
   then raise exception 'Expected % to be learning','frontier-B';end if;
  if (select status from user_knowledge_states where user_id=u and node_id='frontier-E') is distinct from 'learning'
   then raise exception 'Expected % to be learning','frontier-E';end if;
 end if;
 end loop;
 select coalesce(jsonb_agg(to_jsonb(s) order by s.node_id),'[]') into after_uks from user_knowledge_states s where user_id=u and s.node_id not in ('frontier-B','frontier-E');
 if before_uks is distinct from after_uks then raise exception 'Route execution changed unrelated formal UKS';end if;
 raise notice 'PASS: independent frontier/active runs, same-Edge order, hard conjunction, UKS satisfaction, display reorder, fixed point, exact entry state and unchanged unrelated UKS';
end $$;
-- Two independent Micro Runs share a target; an invalid sibling cannot veto
-- the exact valid Run's nested teaching/attempt/completion transaction.
do $$
declare u uuid;c constant text:='acceptance-frontier-micro';v uuid;a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();ba uuid:=gen_random_uuid();bb uuid:=gen_random_uuid();r edge_action_runs;valid_run uuid;steps jsonb;expected jsonb;result jsonb;
begin
 select id into strict u from auth.users order by id limit 1;
 -- B is already practicing because the first transaction exercised practice.
 -- An independent target ensures its previously earned knowledge cannot satisfy this gate.
 insert into knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength)
   values ('frontier-af','frontier-A','frontier-F','prerequisite','Test shared target','hard'),
          ('frontier-cf','frontier-C','frontier-F','prerequisite','Test shared target','hard');
 insert into courses(id,title,description,revision,course_type,lifecycle,target_outcome) values(c,'Parallel Micro regression','Rollback-only','test','standard','published','Target F');
 insert into user_course_states(user_id,course_id) values(u,c);
 -- A non-required Learn path has its own required unit. Completing its
 -- Run alone does not supply the shared knowledge credit.
 insert into micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,estimated_minutes,required,status)
   values('frontier-micro-path','frontier-F',c,'course','Optional route observation','learn',1,false,'published');
 insert into micro_units(id,path_id,title,position,estimated_minutes,required)
   values('frontier-micro-unit','frontier-micro-path','Observe',0,1,true);
 insert into micro_steps(id,unit_id,position,kind,title,content)
   values('frontier-micro-step','frontier-micro-unit',0,'explanation','Observation','Review this route example.');
 insert into knowledge_edge_actions(id,edge_id,type,title,description,estimated_minutes,difficulty,expected_evidence) values(a,'frontier-af','micro_learning','First micro','Exact source A',5,1,'Observation'),(b,'frontier-cf','micro_learning','Second micro','Exact source C',5,1,'Observation');
 insert into course_action_bindings(id,course_id,action_id,micro_path_id,available) values(ba,c,a,'frontier-micro-path',true),(bb,c,b,'frontier-micro-path',true);
 steps:=jsonb_build_array(jsonb_build_object('edgeId','frontier-af','actionId',a,'sourceNodeId','frontier-A','targetNodeId','frontier-F','order',0),jsonb_build_object('edgeId','frontier-cf','actionId',b,'sourceNodeId','frontier-C','targetNodeId','frontier-F','order',1));
 v:=(adopt_personal_course_route(u,c,null,'initial','{}','{}',jsonb_build_object('valid',true,'selectedNodeIds',jsonb_build_array('frontier-A','frontier-C','frontier-F'),'executionSteps',steps),'test')->>'id')::uuid;
 r:=select_route_action_v3(u,c,a,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=a),(select updated_at from course_action_bindings where id=ba),v);
 r:=transition_route_action_v3(u,r.id,'start',v);
 r:=select_route_action_v3(u,c,b,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=b),(select updated_at from course_action_bindings where id=bb),v);
 r:=transition_route_action_v3(u,r.id,'start',v);valid_run:=r.id;
 update course_action_bindings set available=false where id=ba;
 perform start_micro_for_route_v2(u,'frontier-micro-path',c,v,array['frontier-A','frontier-C','frontier-F']);
 select jsonb_build_object('interaction',step.interaction,'kind',step.kind,'revision',path.revision) into expected from micro_steps step join micro_units unit on unit.id=step.unit_id join micro_learning_paths path on path.id=unit.path_id where step.id='frontier-micro-step';
 result:=record_action_micro_step(u,'frontier-micro-path','frontier-micro-unit','frontier-micro-step',c,'valid-parallel-micro','{}',true,'observed',repeat('a',64),1,null,expected,array['frontier-A','frontier-C','frontier-F'],v,valid_run);
 if result->'attempt'->>'action_run_id' is distinct from valid_run::text then raise exception 'Valid Micro did not commit exact Run observation';end if;
 if not exists(select 1 from micro_step_attempts where action_run_id=valid_run and completion_accepted) then raise exception 'Valid parallel Micro step blocked by invalid sibling';end if;
 if (select status from edge_action_runs where id=valid_run) is distinct from 'completed'
   or (select status from edge_action_runs where user_id=u and course_id=c and action_id=a) is distinct from 'in_progress'
   or (select status from user_knowledge_states where user_id=u and node_id='frontier-F') is distinct from 'learning'
   then raise exception 'A parallel observation credited the wrong execution or raised shared mastery'; end if;
 raise notice 'PASS: same-target parallel Micro exact-run submission survives invalid sibling';
end $$;
rollback;
