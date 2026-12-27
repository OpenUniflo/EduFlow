-- Transaction-only checks against real seeded facts; no permanent user/history changes.
begin;
create function pg_temp.expect_node_rejection(statement text) returns void language plpgsql as $$
begin
 begin execute statement;exception when sqlstate 'PT409' or check_violation or foreign_key_violation or unique_violation then return;end;
 raise exception 'Expected Node rejection: %',statement;
end $$;
do $$
declare u uuid; c constant text:='TEST-node-route-local'; root constant text:=case when current_setting('eduflow.route_fixture',true)='synthetic' then 'TEST-Agent' else 'AG01' end;
 other_root constant text:=case when current_setting('eduflow.route_fixture',true)='synthetic' then 'TEST-Independent' else 'PY01' end;
 target_node constant text:=case when current_setting('eduflow.route_fixture',true)='synthetic' then 'TEST-Node' else 'A01' end;
 target_edge constant text:=case when current_setting('eduflow.route_fixture',true)='synthetic' then 'TEST-incoming' else 'knowledge-prerequisite-ag01-a01' end;
  n1 uuid:=gen_random_uuid(); n2 uuid:=gen_random_uuid(); n3 uuid:=gen_random_uuid(); e1 uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); wrong uuid:=gen_random_uuid(); b1 uuid:=gen_random_uuid(); b2 uuid:=gen_random_uuid(); b3 uuid:=gen_random_uuid(); be uuid:=gen_random_uuid(); bm uuid:=gen_random_uuid(); v uuid; snapshot jsonb; steps jsonb; r edge_action_runs; done_id uuid; other_run edge_action_runs; before_uks jsonb; before_facts jsonb; saved record;
  first_v uuid; moved jsonb; selected_id uuid;
begin
 select id into strict u from auth.users order by id limit 1;
 if current_setting('eduflow.route_fixture',true)='synthetic' then
 insert into knowledge_nodes(id,title,description,node_type,scope,current_revision_id,status)
   select n,n,'Local route fixture','conceptual','global',n||':r1','active' from unnest(array[root,other_root,target_node]) n;
 insert into knowledge_node_revisions(id,node_id,version,title,description,node_type)
   select current_revision_id,id,1,title,description,node_type from knowledge_nodes where id=any(array[root,other_root,target_node]);
   insert into knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength)
   values(target_edge,root,target_node,'prerequisite','Real hard incoming edge','hard');
 end if;
 if not is_capability_action_root(root,u) or not is_capability_action_root(other_root,u) then raise exception 'Test needs actual real roots';end if;
 insert into courses(id,title,description,revision,course_type,lifecycle,target_outcome) values(c,'TEST Node scope','Rollback-only','test','standard','published','Explain Agent and Python runtime; implement the factual Agent to LLM dependency');
 insert into user_course_states(user_id,course_id) values(u,c);
 delete from user_knowledge_states where user_id=u and node_id in(root,other_root,target_node);
 select coalesce(jsonb_agg(to_jsonb(s) order by s.node_id),'[]') into before_uks from user_knowledge_states s where user_id=u and s.node_id not in(root,other_root);
 select jsonb_agg(to_jsonb(e) order by e.id) into before_facts from knowledge_edges e;
 insert into course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,experience)
 select c,'task-'||n,n,'TEST artifact '||n,'Submit actual artifact','[]','Artifact','[]','instruction',jsonb_build_object('type','answer','knowledgeNodeId',case when n<3 then root when n=3 then other_root else target_node end) from generate_series(1,4) n;
 insert into assignment_coverages(course_id,id,assignment_id,node_id,role) select c,'coverage-'||n,'task-'||n,case when n<3 then root when n=3 then other_root else target_node end,'practice' from generate_series(1,4) n;
 insert into knowledge_edge_actions(id,node_id,type,title,description,estimated_minutes,difficulty,expected_evidence) values(n1,root,'practice_task','TEST first root work','Background, method and acceptance',5,1,'Artifact'),(n2,root,'practice_task','TEST second root work','Second distinct artifact',5,1,'Artifact'),(n3,other_root,'practice_task','TEST independent root','Independent artifact',5,1,'Artifact'),(m,root,'micro_learning','TEST Node Micro','Study root capability',5,1,'Micro evidence'),(wrong,target_node,'practice_task','TEST reject middle Node','Not a route shortcut',5,1,'Artifact');
 insert into knowledge_edge_actions(id,edge_id,type,title,description,estimated_minutes,difficulty,expected_evidence) values(e1,target_edge,'practice_task','TEST factual Edge','Progress target',5,1,'Artifact');
 insert into course_action_bindings(id,course_id,action_id,assignment_id,available) values(b1,c,n1,'task-1',true),(b2,c,n2,'task-2',true),(b3,c,n3,'task-3',true),(be,c,e1,'task-4',true);
 -- A non-required Learn path has its own required unit. Completing its
 -- Run alone does not supply the shared knowledge credit.
 insert into micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,estimated_minutes,required,status)
   values('TEST-node-choice',root,c,'course','Optional route observation','learn',1,false,'published');
 insert into micro_units(id,path_id,title,position,estimated_minutes,required)
   values('TEST-node-choice'||'-unit','TEST-node-choice','Observe',0,1,true);
 insert into micro_steps(id,unit_id,position,kind,title,content)
   values('TEST-node-choice'||'-step','TEST-node-choice'||'-unit',0,'explanation','Observation','Review this route example.');
 insert into course_action_bindings(id,course_id,action_id,micro_path_id,available) values(bm,c,m,'TEST-node-choice',true);
 perform pg_temp.expect_node_rejection(format('update knowledge_edge_actions set node_id=%L where id=%L',target_node,n1));
 perform pg_temp.expect_node_rejection(format('update knowledge_edge_actions set edge_id=%L where id=%L',target_edge,n1));
 perform pg_temp.expect_node_rejection(format('update course_action_bindings set assignment_id=''task-3'' where id=%L',b1));
 steps:=jsonb_build_array(jsonb_build_object('scope','node','nodeId',root,'actionId',m,'order',0),jsonb_build_object('scope','node','nodeId',root,'actionId',n1,'order',1),jsonb_build_object('scope','node','nodeId',root,'actionId',n2,'order',2),jsonb_build_object('scope','node','nodeId',other_root,'actionId',n3,'order',3),jsonb_build_object('edgeId',target_edge,'actionId',e1,'sourceNodeId',root,'targetNodeId',target_node,'order',4));
 snapshot:=jsonb_build_object('valid',true,'selectedNodeIds',jsonb_build_array(root,other_root,target_node),'executionSteps',steps);
 v:=(adopt_personal_course_route(u,c,null,'initial','{}','{}',snapshot,'test')->>'id')::uuid;
 perform pg_temp.expect_node_rejection(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,n2,v));
 perform pg_temp.expect_node_rejection(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,e1,v));
 perform pg_temp.expect_node_rejection(format('select adopt_personal_course_route(%L,%L,%L,''adjustment'',''{}'',''{}'',%L::jsonb,''test'')',u,c,v,jsonb_set(snapshot,'{executionSteps}',jsonb_build_array(jsonb_build_object('scope','node','nodeId',target_node,'actionId',wrong,'order',0)))));
 perform pg_temp.expect_node_rejection(format('select adopt_personal_course_route(%L,%L,%L,''adjustment'',''{}'',''{}'',%L::jsonb,''test'')',u,c,v,jsonb_set(snapshot,'{executionSteps,0}',(steps->0)-'order')));
 perform pg_temp.expect_node_rejection(format('select adopt_personal_course_route(%L,%L,%L,''adjustment'',''{}'',''{}'',%L::jsonb,''test'')',u,c,v,snapshot||jsonb_build_object('planningCurrentNodeIds',jsonb_build_array('missing-freshness-id'))));
 -- Independent global display order does not gate the other real root.
 other_run:=select_route_action_v3(u,c,n3,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=n3),(select updated_at from course_action_bindings where id=b3),v);
 other_run:=start_practice(u,c,other_run.assignment_id,null,(select revision from public.courses where id=c),other_run.id,v);
 if (select status from user_knowledge_states where user_id=u and node_id=other_root) is distinct from 'practicing'
   then raise exception 'Expected % to be practicing',other_root;end if;
 r:=select_route_action_v3(u,c,m,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=m),(select updated_at from course_action_bindings where id=bm),v);
 r:=transition_route_action_v3(u,r.id,'start',v);
 perform start_micro_for_route_v2(u,'TEST-node-choice',c,v,array[root,other_root,target_node]);
 perform record_action_micro_step(u,'TEST-node-choice','TEST-node-choice'||'-unit','TEST-node-choice'||'-step',c,
   'observe-'||r.id::text,'{}',true,'observed',repeat('a',64),1,null,
   '{"interaction":null,"kind":"explanation","revision":1}',array[root,other_root,target_node],v,r.id);
 if not exists(select from edge_action_runs done join micro_step_attempts a on a.action_run_id=done.id
   where done.id=r.id and done.status='completed' and a.step_id='TEST-node-choice'||'-step' and a.completion_accepted)
 then raise exception 'Missing completion for the exact Micro execution'; end if;
 if (select status from user_knowledge_states where user_id=u and node_id=root) is distinct from 'learning'
   then raise exception 'Expected % to be learning',root;end if;
 if root=any(route_execution_reachable_nodes(u,c)) then raise exception 'Partial Node group cannot reach root';end if;

 r:=select_route_action_v3(u,c,n1,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=n1),(select updated_at from course_action_bindings where id=b1),v);
 if r.edge_id is not null or r.node_id<>root or r.execution_snapshot->>'sourceId' is not null or r.execution_snapshot->>'targetId'<>root then raise exception 'Node snapshot invented an Edge/source';end if;
 perform pg_temp.expect_node_rejection(format('insert into edge_action_runs(user_id,course_id,action_id,node_id,status,selection_key,execution_snapshot) values(%L,%L,%L,%L,''selected'',gen_random_uuid(),''{}'')',u,c,n2,root));
 perform pg_temp.expect_node_rejection(format('insert into edge_action_runs(user_id,course_id,action_id,node_id,status,selection_key,execution_snapshot) values(%L,%L,%L,%L,''selected'',gen_random_uuid(),''{}'')',u,c,e1,root));
 -- Move only the independent root. Keep both its started run and the other
 -- selected practice, with exactly the original steps in each scope.
 first_v:=v; selected_id:=r.id;
 perform pg_temp.expect_node_rejection(format('select adopt_personal_course_route(%L,%L,%L,''adjustment'',''{}'',''{}'',%L::jsonb,''test'')',u,c,v,snapshot-'executionSteps'));
 select jsonb_agg(step||jsonb_build_object('order',position-1) order by position) into moved
   from unnest(array[steps->3,steps->0,steps->1,steps->2,steps->4]) with ordinality a(step,position);
 v:=(adopt_personal_course_route(u,c,v,'adjustment','{}','{}',jsonb_set(snapshot,'{executionSteps}',moved),'test')->>'id')::uuid;
 if v is null or v=first_v then raise exception 'Expected new Route version';end if;
 perform pg_temp.expect_node_rejection(format('select start_practice(%L,%L,%L,null,%L,%L,%L)',u,c,r.assignment_id,(select revision from public.courses where id=c),r.id,first_v));
 if (select status from edge_action_runs where id=selected_id) is distinct from 'selected'
   then raise exception 'Stale version started Node practice'; end if;
 if (start_practice(u,c,other_run.assignment_id,null,(select revision from public.courses where id=c),other_run.id,v)).started_at
    is distinct from other_run.started_at then raise exception 'Re-open changed the independent start time'; end if;
 r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 if r.id is distinct from selected_id or r.execution_snapshot->>'routeVersionId' is distinct from first_v::text
   then raise exception 'Reorder replaced original selection'; end if;
 select * into saved from record_conversation_action_assignment_attempt(u,r.id,'node-first','{"kind":"answer","submissionMode":"conversation","text":"First actual artifact"}','pending',null,'{}','manual',(select revision from public.courses where id=c));
 done_id:=r.id;
 if (select status from user_knowledge_states where user_id=u and node_id=root) is distinct from 'practicing'
   then raise exception 'Expected % to be practicing',root;end if;
 if saved.outcome is distinct from 'pending' or (select status from edge_action_runs where id=done_id) is distinct from 'completed'
   then raise exception 'First pending result did not complete its Run'; end if;
 -- This capability is satisfied by entry, never by inventing the missing second Run.
 if not(root=any(route_execution_reachable_nodes(u,c))) then raise exception 'Practice entry not recognized';end if;
 perform pg_temp.expect_node_rejection(format('select select_route_action_v3(%L,%L,%L,gen_random_uuid(),%L,%L,%L)',u,c,n2,(select updated_at from knowledge_edge_actions where id=n2),(select updated_at from course_action_bindings where id=b2),v));
 if exists(select from edge_action_runs where user_id=u and course_id=c and action_id=n2)
   then raise exception 'Acquired root fabricated a second execution';end if;
 perform assert_route_action_choice(u,c,e1,v,false);
 perform pg_temp.expect_node_rejection(format('select select_route_action_v3(%L,%L,%L,gen_random_uuid(),%L,%L,%L)',u,c,n1,(select updated_at from knowledge_edge_actions where id=n1),(select updated_at from course_action_bindings where id=b1),v));
 r:=select_route_action_v3(u,c,n1,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=n1),(select updated_at from course_action_bindings where id=b1),v,null,done_id);
 r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 if r.execution_snapshot->>'repeatedFromRunId'<>done_id::text then raise exception 'Repeat lineage missing';end if;
 select * into saved from record_conversation_action_assignment_attempt(u,r.id,'node-second','{"kind":"answer","submissionMode":"conversation","text":"Second actual artifact"}','failed',0,'{}','manual',(select revision from public.courses where id=c));
 if saved.outcome is distinct from 'failed' or not exists(select from edge_action_runs
   where id=r.id and status='completed' and assignment_attempt_id=saved.attempt_id)
   then raise exception 'Explicit repeat lost its failed result';end if;
 if (select status from user_knowledge_states where user_id=u and node_id=root) is distinct from 'practicing'
   then raise exception 'Expected % to be practicing',root;end if;
 if (select coalesce(jsonb_agg(to_jsonb(s) order by s.node_id),'[]') from user_knowledge_states s where user_id=u and s.node_id not in(root,other_root)) is distinct from before_uks then raise exception 'Unrelated UKS changed';end if;
 if (select jsonb_agg(to_jsonb(e) order by e.id) from knowledge_edges e) is distinct from before_facts then raise exception 'Facts changed';end if;
 if (select versions.snapshot from personal_course_route_versions versions where id=first_v) is distinct from snapshot then raise exception 'Historical snapshot changed';end if;
 raise notice 'PASS Node scope: constraints, binding target, true roots, independent frontier, local ordering, Practice result lineage, retained selection and execution, ordered observation, acquired root, explicit Repeat, unrelated UKS/facts/history unchanged';
end $$;
do $$
declare u uuid; shared_root constant text:='TEST-required-node'; c constant text:='TEST-node-micro-local'; path constant text:='TEST-node-micro-path'; unit constant text:='TEST-node-micro-unit'; step constant text:='TEST-node-micro-step'; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); v uuid; snap jsonb; r edge_action_runs; prior_status text; result jsonb;
begin
 select id into strict u from auth.users order by id limit 1;
 insert into courses(id,title,description,revision,course_type,lifecycle,target_outcome) values(c,'TEST actual Node Micro','Rollback only','test','standard','published','Describe an Agent');
 -- Separate from the already practicing first root. A fresh shared requirement
 -- is necessary for learned; an arbitrary course addition cannot award it.
 insert into knowledge_nodes(id,title,description,node_type,scope,current_revision_id)
   values(shared_root,'Agent','Test global credit','conceptual','global',shared_root||'-revision');
 insert into knowledge_node_revisions(id,node_id,version,title,description,node_type)
   select current_revision_id,id,1,title,description,node_type from knowledge_nodes where id=shared_root;
 insert into micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,estimated_minutes,status) values(path,shared_root,null,'global','TEST explain an Agent','learn',5,'published');
 insert into micro_units(id,path_id,title,position,estimated_minutes) values(unit,path,'Agent fundamentals',0,5);
 insert into micro_steps(id,unit_id,position,kind,title,content) values(step,unit,0,'explanation','What is an Agent?','An Agent observes an environment, chooses actions towards a goal and uses feedback.');
 insert into knowledge_edge_actions(id,node_id,type,title,description,estimated_minutes,difficulty,expected_evidence) values(a,shared_root,'micro_learning','TEST Node Micro','Read Agent definition and produce an observation',5,1,'Micro observation');
 insert into course_action_bindings(id,course_id,action_id,micro_path_id) values(b,c,a,path);
 snap:=jsonb_build_object('valid',true,'selectedNodeIds',jsonb_build_array(shared_root),'executionSteps',jsonb_build_array(jsonb_build_object('scope','node','nodeId',shared_root,'actionId',a,'order',0)));
 v:=(adopt_personal_course_route(u,c,null,'initial','{}','{}',snap,'test')->>'id')::uuid;
 select status into prior_status from user_knowledge_states where user_id=u and node_id=shared_root;
 r:=select_route_action_v3(u,c,a,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=a),(select updated_at from course_action_bindings where id=b),v);
 r:=transition_route_action_v3(u,r.id,'start',v);
 perform start_micro_for_route_v2(u,path,c,v,array[shared_root]);
 result:=record_action_micro_step(u,path,unit,step,c,'TEST-node-micro-completion','{}',true,'observed',repeat('a',64),1,null,jsonb_build_object('interaction',null,'kind','explanation','revision',1),array[shared_root],v,r.id);
 if (select status from edge_action_runs where id=r.id)<>'completed' then raise exception 'Actual Micro must complete Node Run';end if;
 if not(shared_root=any(route_execution_reachable_nodes(u,c))) then raise exception 'Actual Micro must grant execution reachability';end if;
 if not exists(select 1 from micro_step_attempts where action_run_id=r.id and step_id=step and completion_accepted) then raise exception 'Run-scoped Micro lineage missing';end if;
 if prior_status is null or prior_status in ('explore','learning') then
  if (select status from user_knowledge_states where user_id=u and node_id=shared_root) is distinct from 'learned' then raise exception 'Actual Micro must reach learned';end if;
 elsif prior_status in ('learned','practicing','mastered') then
  if (select status from user_knowledge_states where user_id=u and node_id=shared_root)<>prior_status then raise exception 'Actual Micro downgraded %',prior_status;end if;
 end if;
 if prior_status is distinct from 'mastered' and exists(select 1 from user_knowledge_states where user_id=u and node_id=shared_root and status='mastered') then raise exception 'Actual Micro manufactured mastery';end if;
 raise notice 'PASS actual Node Micro: start, submission, observation lineage, completion, reachability; state raised to learned without mastery';
end $$;
do $$
declare viewer uuid; owner_user uuid; root constant text:=case when current_setting('eduflow.route_fixture',true)='synthetic' then 'TEST-Agent' else 'AG01' end;
begin
 select min(id::text)::uuid,max(id::text)::uuid into viewer,owner_user from auth.users;
 if viewer=owner_user then raise exception 'Visibility check needs two users';end if;
 insert into knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,owner_id,provenance,current_revision_id,status)
 select 'TEST-private-root-probe',title,description,node_type,mastery_criteria,'user',owner_user::text,provenance,'TEST-private-root-probe-rev','active' from knowledge_nodes where id=root;
 insert into knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria) select 'TEST-private-root-probe-rev',id,1,title,description,node_type,mastery_criteria from knowledge_nodes where id='TEST-private-root-probe';
 insert into knowledge_edges(id,source_node_id,target_node_id,relation,reason,associative_strength) values('TEST-private-root-probe-edge','TEST-private-root-probe',root,'enables','TEST private factual context only',0.1);
 if not is_capability_action_root(root,viewer) or is_capability_action_root(root,owner_user) then raise exception 'Caller-visible root mismatch';end if;
 perform set_config('request.jwt.claim.sub',viewer::text,true);
 execute 'set local role authenticated';
 if exists(select 1 from knowledge_nodes where id='TEST-private-root-probe') or exists(select 1 from knowledge_edges where id='TEST-private-root-probe-edge') then raise exception 'Private facts leaked';end if;
 if not exists(select 1 from knowledge_edge_actions where node_id=root) then raise exception 'Visible Node action missing under RLS';end if;
 if exists(select 1 from edge_action_runs where user_id<>viewer) then raise exception 'Run ownership RLS failed';end if;
 execute 'reset role';
 raise notice 'PASS caller-visible root and authenticated RLS: other user private incoming does not disqualify root or leak facts/runs';
end $$;
rollback;
