create table public.course_activity_proposals (
 id uuid primary key default gen_random_uuid(), author_id uuid not null references auth.users(id),
 course_id text not null references public.courses(id), criterion_id text not null, criterion_version integer not null,
 activities jsonb not null, published_at timestamptz,
 foreign key(criterion_id,criterion_version) references public.mastery_criteria(id,version)
);
alter table public.course_activity_proposals enable row level security;
revoke all on public.course_activity_proposals from public,anon,authenticated;
grant select,insert,update on public.course_activity_proposals to service_role;

create function public.apply_course_activity_proposal(p_actor uuid,p_id uuid,p_course text)
returns integer language plpgsql security invoker set search_path='' as $$
declare draft public.course_activity_proposals%rowtype; standard public.mastery_criteria%rowtype;
 item jsonb; course_path text; added integer:=0; unit text;
begin
 select * into strict draft from public.course_activity_proposals where id=p_id and course_id=p_course and author_id=p_actor for update;
 if not exists(select 1 from public.profiles where id=p_actor and role in ('teacher','admin'))
 or not exists(select 1 from public.courses where id=draft.course_id and course_type='standard' and lifecycle='published')
 then raise insufficient_privilege; end if;
 if draft.published_at is not null then return 0; end if;
 select m.* into strict standard from public.mastery_criteria m where m.id=draft.criterion_id and m.version=draft.criterion_version
 and m.status='active' and exists(select 1 from public.curriculum_coverages cc where cc.course_id=draft.course_id and cc.node_id=m.knowledge_id) for share;
 perform pg_advisory_xact_lock(hashtextextended(draft.course_id||':'||standard.id,0));
 for item in select value from jsonb_array_elements(draft.activities) loop
   if exists(select 1 from public.course_criterion_activities a join public.micro_learning_paths p on p.id=a.path_id and p.status='published' and p.revision=a.path_revision
      where a.course_id=draft.course_id and a.criterion_id=standard.id and a.criterion_version=standard.version and a.purpose=item->>'method') then continue; end if;
   course_path:=gen_random_uuid()::text; unit:=gen_random_uuid()::text;
   insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,description,mode,estimated_minutes,required,status,revision)
    values(course_path,standard.knowledge_id,draft.course_id,'course',item->>'title',standard.title,'learn',5,false,'published',1);
   insert into public.micro_units(id,path_id,title,position,estimated_minutes,required)
    values(unit,course_path,item->>'title',0,5,true);
   insert into public.micro_steps(id,unit_id,position,kind,title,content) values(gen_random_uuid()::text,unit,0,'explanation',item->>'title',item->>'explanation');
   insert into public.micro_steps(id,unit_id,position,kind,title,content,interaction,success_feedback,retry_feedback)
    values(gen_random_uuid()::text,unit,1,'interaction','练习',item->>'question',jsonb_build_object(
    'type','choice','options',item->'options','correctIndex',item->'correctIndex'),item->>'rationale',item->>'hint');
   insert into public.micro_step_criteria(step_id,criterion_id,criterion_version,purpose)
    select s.id, standard.id, standard.version,'instruction' from public.micro_steps s where s.unit_id=unit;
   insert into public.course_criterion_activities values(draft.course_id,standard.id,standard.version,course_path,1,item->>'method',added);
   added:=added+1;
 end loop;
 update public.course_activity_proposals set published_at=now() where id=p_id;
 return added;
end $$;
revoke all on function public.apply_course_activity_proposal(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.apply_course_activity_proposal(uuid,uuid,text) to service_role;
