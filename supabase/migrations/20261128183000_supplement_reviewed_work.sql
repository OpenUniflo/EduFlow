alter table public.work_standard_proofs add column recorded_at timestamptz not null default now(),
  add column reviewer_id uuid references auth.users(id);
create function public.supplement_work_proofs(p_reviewer uuid,p_attempt uuid,p_expected_result uuid,p_proofs jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare sub public.learning_attempts%rowtype; latest public.performance_results%rowtype; entry jsonb; added integer:=0;
begin
 if not exists(select 1 from public.profiles where id=p_reviewer and role in('admin','teacher')) then raise insufficient_privilege; end if;
 select a.* into strict sub from public.learning_attempts a join public.courses c on c.id=a.course_id and c.course_type='standard'
 where a.id=p_attempt and a.withdrawn_at is null and a.user_id<>p_reviewer for update of a;
 select * into strict latest from public.performance_results where attempt_id=sub.id order by version desc limit 1;
 if latest.id<>p_expected_result or latest.outcome='pending' then raise exception 'stale_result'; end if;
 if jsonb_typeof(p_proofs) is distinct from 'array' or jsonb_array_length(p_proofs) not between 1 and 100 then raise exception 'invalid_proofs'; end if;
 for entry in select value from jsonb_array_elements(p_proofs) loop
   if not exists(select 1 from public.mastery_criteria m join public.assignment_coverages ac on ac.node_id=m.knowledge_id
    where ac.required and ac.role='assess' and ac.course_id=sub.course_id and ac.assignment_id=sub.assignment_id
     and m.id=entry->>'id' and m.version=(entry->>'version')::int and m.status='active')
    then raise exception 'invalid_standard'; end if;
   insert into public.work_standard_proofs(result_id,criterion_id,criterion_version,evidence_location,reviewer_id)
     values(latest.id,entry->>'id',(entry->>'version')::int,entry->>'location',p_reviewer)
     on conflict do nothing;
   if found then added:=added+1; end if;
 end loop;
 return added;
end $$;
revoke all on function public.supplement_work_proofs(uuid,uuid,uuid,jsonb) from public,authenticated,anon;
grant execute on function public.supplement_work_proofs(uuid,uuid,uuid,jsonb) to service_role;
