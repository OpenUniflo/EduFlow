create table public.personal_work_proposals (
 id uuid primary key default gen_random_uuid(), course_id text not null references public.courses(id) on delete cascade,
 owner_id uuid not null references auth.users(id), title text not null, description text not null,
 requirements jsonb not null, deliverable text not null, standards jsonb not null,
 assignment_id text, created_at timestamptz not null default now(),
 unique(course_id,assignment_id), foreign key(course_id,assignment_id) references public.course_assignments(course_id,id)
);
alter table public.personal_work_proposals enable row level security;
revoke all on public.personal_work_proposals from public,anon,authenticated;
grant select,insert,update on public.personal_work_proposals to service_role;
create function public.apply_personal_work(p_owner uuid,p_course text,p_id uuid)
returns text language plpgsql security invoker set search_path='' as $$
declare draft public.personal_work_proposals%rowtype; work text; ref jsonb; item public.mastery_criteria%rowtype;
begin
 perform 1 from public.courses where id=p_course and course_type='personal' and owner_user_id=p_owner and lifecycle='published' for update;
 if not found then raise insufficient_privilege; end if;
 select * into strict draft from public.personal_work_proposals where id=p_id and course_id=p_course and owner_id=p_owner for update;
 if draft.assignment_id is not null then return draft.assignment_id; end if;
 work:=gen_random_uuid()::text;
 insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode)
 values(p_course,work,(select coalesce(max(display_order),0)+1 from public.course_assignments where course_id=p_course),draft.title,draft.description,draft.requirements,draft.deliverable,
 (select jsonb_agg(x->'title' order by n) from jsonb_array_elements(draft.standards) with ordinality as r(x,n)),'instruction');
 for ref in select value from jsonb_array_elements(draft.standards) loop
   select m.* into strict item from public.mastery_criteria m where m.id=ref->>'id' and m.version=(ref->>'version')::int
    and m.title=ref->>'title' and m.status='active' and exists(select 1 from public.curriculum_coverages c where c.course_id=p_course and c.node_id=m.knowledge_id) for share;
   if not exists(select 1 from public.assignment_coverages where course_id=p_course and assignment_id=work and node_id=item.knowledge_id) then
     insert into public.assignment_coverages(course_id,id,assignment_id,node_id,role,required) values(p_course,gen_random_uuid()::text,work,item.knowledge_id,'assess',true);
   end if;
   insert into public.personal_learning_goal_criteria values(p_course,work,item.id,item.version,item.title,
    (select count(*) from public.personal_learning_goal_criteria where course_id=p_course and assignment_id=work));
 end loop;
 update public.personal_work_proposals set assignment_id=work where id=p_id;
 return work;
end $$;
revoke all on function public.apply_personal_work(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.apply_personal_work(uuid,text,uuid) to service_role;
