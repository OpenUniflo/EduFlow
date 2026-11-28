create table public.course_resource_drafts(
 id uuid primary key default gen_random_uuid(),course_id text not null references public.courses(id) on delete cascade,
 node_id text not null references public.knowledge_nodes(id),actor_id uuid not null references auth.users(id) on delete cascade,
 items jsonb not null,applied_at timestamptz
);
alter table public.course_resource_drafts enable row level security;
revoke all on public.course_resource_drafts from public,anon,authenticated;
grant select,insert,update on public.course_resource_drafts to service_role;
create function public.publish_course_resource_draft(p_actor uuid,p_course text,p_id uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare d public.course_resource_drafts%rowtype; c public.courses%rowtype; item jsonb; q jsonb;
 lesson text; unit text; cp text; cu text; st text; n integer:=0; pos integer:=0;
 ready record; is_required boolean;
begin
 select * into strict c from public.courses where id=p_course for update;
 if c.lifecycle='archived' or not (case when c.course_type='personal' then c.owner_user_id=p_actor
 else exists(select from public.profiles where id=p_actor and role in ('teacher','admin')) end) then raise insufficient_privilege;end if;
 select * into strict d from public.course_resource_drafts where id=p_id and course_id=p_course and actor_id=p_actor for update;
 if d.applied_at is not null then return 0;end if;
 if not exists(select from public.curriculum_coverages where course_id=p_course and node_id=d.node_id)
 and not exists(select from public.course_authoring_drafts ds cross join lateral jsonb_array_elements(ds.payload#>'{previewRuntime,curriculumCoverages}') cv where ds.course_id=p_course and cv->>'nodeId'=d.node_id)
 then raise exception 'scope_changed';end if;
 select not exists(select from public.micro_learning_paths where course_id=p_course and knowledge_id=d.node_id and mode='learn' and required and status='published')
 and not exists(select from public.mastery_criteria m where m.knowledge_id=d.node_id and m.status='active' and m.required
 and not exists(select from jsonb_array_elements(d.items) it where it->>'id'=m.id and (it->>'version')::int=m.version and (it->>'needsTeaching')::boolean)) into is_required;
 for item in select value from jsonb_array_elements(d.items) loop
   select * into strict ready from public.course_standard_readiness(p_course,array[d.node_id]) where id=item->>'id' and version=(item->>'version')::int;
   if (item->>'needsTeaching')::boolean and not ready.teaching then
     if lesson is null then
       lesson:=gen_random_uuid()::text;unit:=gen_random_uuid()::text;
       insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,description,mode,estimated_minutes,required,status,revision)
       select lesson,d.node_id,p_course,'course',k.title||' · 案例与实作',k.description,'learn',5,is_required,'published',1 from public.knowledge_nodes k where k.id=d.node_id;
       insert into public.micro_units(id,path_id,title,position,estimated_minutes,required)values(unit,lesson,'案例与练习',0,5,true);n:=n+1;
     end if;
     st:=gen_random_uuid()::text;
     insert into public.micro_steps(id,unit_id,position,kind,title,content) values(st,unit,pos,'explanation',item->>'title',item->>'lesson');pos:=pos+1;
     insert into public.micro_step_criteria values(st,ready.id,ready.version,'instruction');
     q:=item->'practice';st:=gen_random_uuid()::text;
     insert into public.micro_steps(id,unit_id,position,kind,title,content,interaction,success_feedback,retry_feedback) values(st,unit,pos,'interaction','练习',q->>'prompt',
       jsonb_build_object('type','choice','options',q->'options','correctIndex',q->'correct'),q->>'reason',q->>'reason');pos:=pos+1;
     insert into public.micro_step_criteria values(st,ready.id,ready.version,'instruction');
     insert into public.course_criterion_activities values(p_course,ready.id,ready.version,lesson,1,'example',0);
   end if;
   if c.course_type='standard' and (item->>'needsCheck')::boolean and not ready.independent_check and jsonb_typeof(item->'check')='object' then
     q:=item->'check';cp:=gen_random_uuid()::text;cu:=gen_random_uuid()::text;st:=gen_random_uuid()::text;
     insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,description,mode,estimated_minutes,required,status,revision)
     values(cp,d.node_id,p_course,'course','独立检查 · '||(item->>'title'),item->>'title','learn',3,false,'published',1);
     insert into public.micro_units(id,path_id,title,position,estimated_minutes,required)values(cu,cp,'独立检查',0,3,true);
     insert into public.micro_steps(id,unit_id,position,kind,title,content,interaction,success_feedback,retry_feedback)values(st,cu,0,'check','独立检查',q->>'prompt',
       jsonb_build_object('type','choice','options',q->'options','correctIndex',q->'correct'),q->>'reason','请回顾该项标准后再尝试。');
     insert into public.micro_step_criteria values(st,ready.id,ready.version,'evidence');
     insert into public.course_criterion_activities values(p_course,ready.id,ready.version,cp,1,'check',0);n:=n+1;
   end if;
 end loop;
 update public.course_resource_drafts set applied_at=now() where id=d.id;return n;
end $$;
revoke all on function public.publish_course_resource_draft(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.publish_course_resource_draft(uuid,text,uuid) to service_role;
