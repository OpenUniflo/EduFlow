-- Run using psql -X on a disposable local rehearsal. The optional upgrade
-- runs only on the exact prefix, using the local CLI migration in this
-- transaction. Neither fixture data nor DDL survives ROLLBACK.
\set ON_ERROR_STOP on
begin;
do $$
begin
 if current_database() !~ '^eduflow_(session_[0-9a-f]{32}|upgrade_[0-9]+_[0-9]+)$'
    or current_setting('plan_c.fixture',true) is distinct from 'isolated-upgrade'
 then raise exception 'Expected a disposable rehearsal'; end if;
end $$;

create temp table authority_data on commit drop as
select gen_random_uuid() learner,gen_random_uuid() reviewer,gen_random_uuid() source,
 gen_random_uuid() other_source,gen_random_uuid()::text course,gen_random_uuid()::text node;
do $$
declare x record;
begin
 select * into strict x from authority_data;
 insert into auth.users(id) values(x.learner),(x.reviewer);
 insert into profiles(id,role) values(x.learner,'student'),(x.reviewer,'admin')
   on conflict(id) do update set role=excluded.role;
 insert into knowledge_nodes(id,title,description,node_type,mastery_criteria,scope,provenance,current_revision_id,status)
   values(x.node,'Practice','Fixture','conceptual','[]','global','[]',x.node||':r1','active');
 insert into knowledge_node_revisions(id,node_id,version,title,description,node_type,mastery_criteria,created_by,change_reason)
   values(x.node||':r1',x.node,1,'Practice','Fixture','conceptual','[]',x.reviewer,'Fixture');
 insert into courses(id,title,description,revision,author_user_id,course_type,lifecycle,target_outcome)
   values(x.course,'Local test','Conversation exercise','r1',x.reviewer,'standard','published','Output');
 insert into course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,experience,completion_criterion,point_placement)
   select x.course,task,position,task,'Fixture','[]','Answer','["Complete answer"]','instruction','{"type":"answer"}','submitted',
     jsonb_build_object('nodeId',x.node,'required',true)
   from unnest(array['first','pending','history']) with ordinality as tasks(task,position);
 insert into assignment_coverages(course_id,id,assignment_id,node_id,role,required)
   select course_id,id,id,x.node,'practice',true from course_assignments where course_id=x.course;
 insert into micro_learning_paths(id,knowledge_id,course_id,scope,mode,title,estimated_minutes,required,status)
   values(x.node,x.node,null,'global','learn','Required work',1,true,'published');
 insert into micro_units(id,path_id,title,position,estimated_minutes,required)
   values(x.node,x.node,'Unit',0,1,true);
 insert into micro_steps(id,unit_id,position,kind,title,content)
   values(x.node,x.node,0,'explanation','Read','Fixture');
 insert into user_evidence_sources(id,user_id,title,storage_path,content_type,byte_size,parse_status,source_sha256)
   values(x.source,x.learner,'Owned.txt',x.learner||'/'||x.source,'text/plain',10,'ready',repeat('a',64)),
         (x.other_source,x.reviewer,'Other.txt',x.reviewer||'/'||x.other_source,'text/plain',10,'ready',repeat('b',64));
 execute 'set local role service_role';
 perform record_course_activity(x.learner,x.course,'r1','join',p_activity_version=>'none');
end $$;
reset role;

-- Both forms use the same authority and history assertions. A fresh candidate
-- creates history through the current service, never via a retired name.
\if :{?practice_migration}
select set_config('plan_c.expected_versions', :'prefix_sha256',true);
do $$
declare x record; legacy record;
begin
 if (select count(*)<>322 or encode(sha256(convert_to(string_agg(version||E'\n','' order by version),'UTF8')),'hex')
       <>current_setting('plan_c.expected_versions') from supabase_migrations.schema_migrations)
    or has_table_privilege('authenticated','public.user_course_states','UPDATE')
    or to_regprocedure('public.record_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text)') is null
 then raise exception 'Not the registered pre-cutover prefix'; end if;
 select * into strict x from authority_data;
 execute 'set local role service_role';
 perform start_practice(x.learner,x.course,'history',null,'r1');
 select * into strict legacy from record_assignment_attempt(x.learner,x.course,'history','acceptance-legacy',
   jsonb_build_object('kind','answer','text','Labelled legacy acceptance fixture'),'passed',1,'{}','rule');
 if legacy.duplicate or legacy.outcome<>'passed' then raise exception 'Expected one genuine pre-upgrade submission'; end if;
end $$;
reset role;
\else
do $$
declare x record;
begin
 select * into strict x from authority_data;
 execute 'set local role service_role';
 perform start_practice(x.learner,x.course,'history',null,'r1');
 perform record_conversation_assignment_attempt(x.learner,x.course,'history','acceptance-history',
   '{"kind":"answer","text":"History","submissionMode":"conversation"}','passed',1,'{}','rule','r1');
end $$;
reset role;
\endif

create temporary view original_receipt as
 select a.user_id, a.id, t.course_revision, to_jsonb(a) attempt,to_jsonb(t) terms,
   to_jsonb(r) result,to_jsonb(e) evidence,to_jsonb(s) original_state
 from authority_data x join learning_attempts a on a.user_id=x.learner and a.course_id=x.course and a.assignment_id='history'
 join private.platform_attempt_terms t on t.attempt_id=a.id
 join performance_results r on r.attempt_id=a.id and r.user_id=x.learner and r.outcome='passed'
 join knowledge_evidence e on e.user_id=x.learner and e.node_id=x.node and e.source_entity_id=r.id::text
 join user_assignment_states s on s.user_id=a.user_id and s.course_id=a.course_id and s.assignment_id=a.assignment_id;
create temp table receipt_before on commit drop as select * from original_receipt;
\if :{?practice_migration}
\i :practice_migration
\endif

do $$
declare x record; historical record; first record; repeated record; pending record; graded record;
 ordinary regprocedure:='public.record_conversation_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure;
 action regprocedure:='public.record_conversation_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text,text)'::regprocedure;
 written jsonb;
begin
 if to_regprocedure('public.record_assignment_attempt(uuid,text,text,text,jsonb,text,numeric,jsonb,text)') is not null
    or to_regprocedure('public.record_action_assignment_attempt(uuid,uuid,text,jsonb,text,numeric,jsonb,text)') is not null
    or to_regprocedure('private.write_practice_attempt(uuid,text,text,uuid,boolean,text,jsonb,text,numeric,jsonb,text)') is not null
 then raise exception 'Retired write still exposed'; end if;
 if exists(select from unnest(array[ordinary,action]) fn where has_function_privilege('authenticated',fn,'execute')
    or has_function_privilege('anon',fn,'execute') or not has_function_privilege('service_role',fn,'execute'))
 then raise exception 'Incorrect conversation authority'; end if;
 select * into strict x from authority_data;
 select * into strict historical from receipt_before;
 if (select count(*) from original_receipt)<>1 or not exists(
     select from original_receipt r where to_jsonb(r)=to_jsonb(historical))
 then raise exception 'Preexisting receipt, result, evidence, terms or state changed'; end if;
 execute 'set local role service_role';
 if not exists(select from owner_practice_context(x.learner,array[historical.id]) where revision='r1' and assignment_id='history')
   or exists(select from owner_practice_context(x.reviewer,array[historical.id]))
 then raise exception 'Original receipt authority changed'; end if;
 perform start_practice(x.learner,x.course,'first',null,'r1');
 -- Check foreign files on an eligible task. A prior completed result would
 -- hide this failure behind the ordinary already-submitted guard.
 begin
   perform record_conversation_assignment_attempt(x.learner,x.course,'first','acceptance-other-source',
      jsonb_build_object('kind','answer','text','本人工作','attachmentSourceIds',jsonb_build_array(x.other_source),'submissionMode','conversation'),
      'passed',1,'{}','rule','r1');
   raise exception 'Other owner source was accepted';
 exception when check_violation then
   if sqlerrm<>'Owned ready attachment required' then raise; end if;
 end;
 written:=jsonb_build_object('kind','answer','text','本人计算与依据','attachmentSourceIds',jsonb_build_array(x.source),'submissionMode','conversation');
 select * into strict first from record_conversation_assignment_attempt(x.learner,x.course,'first','acceptance-first',written,'passed',1,'{}','rule','r1');
 if first.duplicate or first.outcome<>'passed' or exists(select from user_knowledge_states where user_id=x.learner and status='mastered')
    or recompute_knowledge_mastery(x.learner,x.node,x.course)
 then raise exception 'Conversation completion granted capability without all requirements';end if;
 update user_evidence_sources set archived_at=now() where id=x.source;
 select * into strict repeated from record_conversation_assignment_attempt(x.learner,x.course,'first','acceptance-first',written,'passed',1,'{}','rule','r1');
 if not repeated.duplicate or repeated.attempt_id<>first.attempt_id or repeated.result_id<>first.result_id
 then raise exception 'Saved retry lost identity after archival';end if;
 perform start_practice(x.learner,x.course,'pending',null,'r1');
 select * into strict pending from record_conversation_assignment_attempt(x.learner,x.course,'pending','acceptance-pending',
   '{"kind":"answer","text":"本人工作待评审","submissionMode":"conversation"}','pending',null,'{}','manual','r1');
 select * into strict graded from review_work_and_standards(x.reviewer,pending.attempt_id,pending.result_id,'r1',gen_random_uuid(),
   '[{"rubric":"Complete answer","index":0,"passed":true,"evidence":"Complete written work"}]','[]');
 if graded.outcome<>'passed' or exists(select from user_knowledge_states where user_id=x.learner and status='mastered')
    or recompute_knowledge_mastery(x.learner,x.node,x.course)
 then raise exception 'Manual conversation review granted capability despite incomplete learning';end if;
 if (select count(*) from learning_attempts where user_id=x.learner and id<>historical.id)<>2
   or (select count(*) from performance_results where user_id=x.learner and attempt_id<>historical.id)<>3
 then raise exception 'Attempt or immutable result history lost';end if;
 -- Restore the original complete required learning control only after the
 -- incomplete and review controls. Keep the same original historical attempt.
 perform record_micro_step_attempt_v2(x.learner,x.node,x.node,x.node,null,'acceptance-micro-step',
   null,true,'observed',encode(sha256(convert_to('{"interaction":null,"kind":"explanation","revision":1}','UTF8')),'hex'),
   100,null,'{"interaction":null,"kind":"explanation","revision":1}',null,null);
 if not recompute_knowledge_mastery(x.learner,x.node,x.course)
 then raise exception 'Conversation permanently blocked mastery with valid history';end if;
 if exists(select from personal_course_route_versions where user_id=x.learner)
 then raise exception 'Completion created Route Version';end if;
 raise notice 'PASS: service-only RPC, owned files, no automatic mastery, exact retry, immutable history, manual isolation, valid completion, no Route write';
end $$;
rollback;
