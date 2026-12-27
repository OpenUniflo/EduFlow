-- Run after the forward migration on a disposable local database, or prepend that
-- migration inside this transaction. All test curriculum/run changes roll back.
begin;
create function pg_temp.expect_route_rejection(statement text) returns void language plpgsql as $$
begin
 begin execute statement; exception when sqlstate 'PT409' or check_violation then return; end;
 raise exception 'Expected ordered Route rejection: %',statement;
end $$;
do $$
declare u uuid; synthetic constant boolean:=current_setting('eduflow.route_fixture',true)='synthetic';
 origin_node constant text:=case when synthetic then 'TEST-route-start' else 'A01' end;
 middle_node constant text:=case when synthetic then 'TEST-route-middle' else 'A02' end;
 last_node constant text:=case when synthetic then 'TEST-route-end' else 'R01' end;
 first_edge constant text:=case when synthetic then 'TEST-route-first' else 'knowledge-prerequisite-a01-a02' end;
 last_edge constant text:=case when synthetic then 'TEST-route-second' else 'knowledge-prerequisite-a02-r01' end;
 c constant text:='acceptance-ordered-route-local'; m uuid:=gen_random_uuid(); bm uuid:=gen_random_uuid(); a1 uuid:=gen_random_uuid(); a2 uuid:=gen_random_uuid(); a3 uuid:=gen_random_uuid(); b1 uuid:=gen_random_uuid(); b2 uuid:=gen_random_uuid(); b3 uuid:=gen_random_uuid(); v uuid; steps jsonb; r edge_action_runs; future uuid; before_uks jsonb; after_uks jsonb; saved record;
begin
 select id into strict u from auth.users order by id limit 1;
 if synthetic then
 insert into knowledge_nodes(id,title,description,node_type,scope,current_revision_id,status)
   select n,n,'Local route fixture','conceptual','global',n||':r1','active' from unnest(array[origin_node,middle_node,last_node]) n;
 insert into knowledge_node_revisions(id,node_id,version,title,description,node_type)
   select current_revision_id,id,1,title,description,node_type from knowledge_nodes where id=any(array[origin_node,middle_node,last_node]);
   insert into knowledge_edges(id,source_node_id,target_node_id,relation,reason,prerequisite_strength)
     values(first_edge,origin_node,middle_node,'prerequisite','Genuine first edge','hard'),
           (last_edge,middle_node,last_node,'prerequisite','Genuine next edge','hard');
 end if;
 insert into courses(id,title,description,revision,course_type,lifecycle,target_outcome) values(c,'Local ordered RPC check','Transaction-only test','test','standard','published',origin_node||' → '||middle_node||' → '||last_node);
 insert into user_course_states(user_id,course_id) values(u,c);
 insert into course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,experience)
 select c,'task-'||n,n,'Submit work '||n,'Actual execution record','[]','Work artifact','[]','instruction',jsonb_build_object('type','answer','knowledgeNodeId',case when n<3 then middle_node else last_node end) from generate_series(1,3) n;
 insert into assignment_coverages(course_id,id,assignment_id,node_id,role) select c,'coverage-'||n,'task-'||n,case when n<3 then middle_node else last_node end,'practice' from generate_series(1,3) n;
 insert into knowledge_edge_actions(id,edge_id,type,title,description,estimated_minutes,difficulty,expected_evidence)
 values(a1,first_edge,'practice_task','First','First actual work',5,1,'Artifact'),(a2,first_edge,'practice_task','Second','Second actual work',5,1,'Artifact'),(a3,last_edge,'practice_task','Next edge','Next actual work',5,1,'Artifact');
 insert into course_action_bindings(id,course_id,action_id,assignment_id,available) values(b1,c,a1,'task-1',true),(b2,c,a2,'task-2',true),(b3,c,a3,'task-3',true);
 insert into user_knowledge_states(user_id,node_id,status,mastery_origin) values(u,origin_node,'learned','direct') on conflict(user_id,node_id) do update set status='learned';
 delete from user_knowledge_states where user_id=u and node_id in(middle_node,last_node);
 select coalesce(jsonb_agg(to_jsonb(s) order by s.node_id),'[]') into before_uks from user_knowledge_states s where user_id=u and s.node_id not in (middle_node,last_node);
 -- A non-required Learn path has its own required unit. Completing its
 -- Run alone does not supply the shared knowledge credit.
 insert into micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,estimated_minutes,required,status)
   values('ordered-path',middle_node,c,'course','Optional route observation','learn',1,false,'published');
 insert into micro_units(id,path_id,title,position,estimated_minutes,required)
   values('ordered-path'||'-unit','ordered-path','Observe',0,1,true);
 insert into micro_steps(id,unit_id,position,kind,title,content)
   values('ordered-path'||'-step','ordered-path'||'-unit',0,'explanation','Observation','Review this route example.');
 insert into knowledge_edge_actions(id,edge_id,type,title,description,estimated_minutes,difficulty,expected_evidence)
   values(m,first_edge,'micro_learning','First observation','See example',1,1,'Observation');
 insert into course_action_bindings(id,course_id,action_id,micro_path_id) values(bm,c,m,'ordered-path');
 steps:=jsonb_build_array(jsonb_build_object('edgeId',first_edge,'actionId',m,'sourceNodeId',origin_node,'targetNodeId',middle_node,'order',0),jsonb_build_object('edgeId',first_edge,'actionId',a1,'sourceNodeId',origin_node,'targetNodeId',middle_node,'order',1),jsonb_build_object('edgeId',first_edge,'actionId',a2,'sourceNodeId',origin_node,'targetNodeId',middle_node,'order',2),jsonb_build_object('edgeId',last_edge,'actionId',a3,'sourceNodeId',middle_node,'targetNodeId',last_node,'order',3));
 v:=(adopt_personal_course_route(u,c,null,'initial','{}','{}',jsonb_build_object('valid',true,'selectedNodeIds',to_jsonb(array[origin_node,middle_node,last_node]),'executionSteps',steps),'test')->>'id')::uuid;
 perform pg_temp.expect_route_rejection(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,a2,v));
 -- Simulate an old future Run; both start and new submission must revalidate.
 insert into edge_action_runs(user_id,course_id,action_id,edge_id,binding_id,assignment_id,status,selection_key,execution_version,execution_snapshot) values(u,c,a2,first_edge,b2,'task-2','in_progress',gen_random_uuid(),2,jsonb_build_object('action',(select to_jsonb(a) from knowledge_edge_actions a where id=a2),'binding',(select to_jsonb(b) from course_action_bindings b where id=b2),'sourceId',origin_node,'targetId',middle_node,'routeVersionId',v)) returning id into future;
 perform pg_temp.expect_route_rejection(format('select start_practice(%L,%L,%L,null,%L,%L,%L)',u,c,'task-2',(select revision from public.courses where id=c),future,v));
 perform pg_temp.expect_route_rejection(format('select record_conversation_action_assignment_attempt(%L,%L,''future-submit'',''{"kind":"answer","submissionMode":"conversation","text":"Work"}'',''pending'',null,''{}'',''manual'',%L)',u,future,(select revision from public.courses where id=c)));
 delete from edge_action_runs where id=future;
 r:=select_route_action_v3(u,c,m,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=m),(select updated_at from course_action_bindings where id=bm),v);
 r:=transition_route_action_v3(u,r.id,'start',v);
 perform start_micro_for_route_v2(u,'ordered-path',c,v,array[origin_node,middle_node,last_node]);
 perform record_action_micro_step(u,'ordered-path','ordered-path'||'-unit','ordered-path'||'-step',c,
   'observe-'||r.id::text,'{}',true,'observed',repeat('a',64),1,null,
   '{"interaction":null,"kind":"explanation","revision":1}',array[origin_node,middle_node,last_node],v,r.id);
 if not exists(select from edge_action_runs done join micro_step_attempts a on a.action_run_id=done.id
   where done.id=r.id and done.status='completed' and a.step_id='ordered-path'||'-step' and a.completion_accepted)
 then raise exception 'Missing completion for the exact Micro execution'; end if;
 if (select status from user_knowledge_states where user_id=u and node_id=middle_node) is distinct from 'learning'
   then raise exception 'Expected % to be learning',middle_node;end if;
 if middle_node=any(route_execution_reachable_nodes(u,c)) then raise exception 'Partial Edge group cannot reach target';end if;
 perform pg_temp.expect_route_rejection(format('select assert_route_action_choice(%L,%L,%L,%L,false)',u,c,a3,v));
 r:=select_route_action_v3(u,c,a1,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=a1),(select updated_at from course_action_bindings where id=b1),v);
 r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 select * into saved from record_conversation_action_assignment_attempt(u,r.id,'first-submit','{"kind":"answer","submissionMode":"conversation","text":"First real work"}','pending',null,'{}','manual',(select revision from public.courses where id=c));
 if saved.outcome<>'pending' or (select status from edge_action_runs where id=r.id)<>'completed' then raise exception 'Pending submission must complete Run';end if;
 if (select status from user_knowledge_states where user_id=u and node_id=middle_node) is distinct from 'practicing'
   then raise exception 'Expected % to be practicing',middle_node;end if;
 if exists(select from edge_action_runs where user_id=u and course_id=c and action_id=a2)
   then raise exception 'Practice entry fabricated the next Run';end if;
 r:=select_route_action_v3(u,c,a2,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=a2),(select updated_at from course_action_bindings where id=b2),v);
 r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 select * into saved from record_conversation_action_assignment_attempt(u,r.id,'second-submit','{"kind":"answer","submissionMode":"conversation","text":"Second real work"}','failed',0,'{}','manual',(select revision from public.courses where id=c));
 if saved.outcome is distinct from 'failed' or (select status from edge_action_runs where id=r.id) is distinct from 'completed'
   then raise exception 'A failed assessment must still complete its exact Run';end if;
 if not(middle_node=any(route_execution_reachable_nodes(u,c))) then raise exception 'Completed Edge group must reach target';end if;
 r:=select_route_action_v3(u,c,a3,gen_random_uuid(),(select updated_at from knowledge_edge_actions where id=a3),(select updated_at from course_action_bindings where id=b3),v);
 r:=start_practice(u,c,r.assignment_id,null,(select revision from public.courses where id=c),r.id,v);
 perform pg_temp.expect_route_rejection(format('select adopt_personal_course_route(%L,%L,%L,''adjustment'',''{}'',''{}'',%L::jsonb,''test'')',u,c,v,jsonb_build_object('valid',true,'executionSteps',steps-3)));
 if (select status from user_knowledge_states where user_id=u and node_id=last_node) is distinct from 'practicing'
   then raise exception 'Expected % to be practicing',last_node;end if;
 select coalesce(jsonb_agg(to_jsonb(s) order by s.node_id),'[]') into after_uks from user_knowledge_states s where user_id=u and s.node_id not in (middle_node,last_node);
 if after_uks is distinct from before_uks then raise exception 'Unrelated UKS changed during Action execution';end if;
 raise notice 'PASS: current gate, legacy future start/submit rejection, pending/failed completion, all-actions reachability, active conflict, practicing on actual entry, byte-equivalent unrelated UKS';
end $$;
rollback;
