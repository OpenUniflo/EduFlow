-- Independent review may cite a demonstrated standard on any covered Knowledge.
-- Required task coverage remains the criterion for mandatory preparation.
create or replace function public.review_work_and_standards(p_reviewer uuid,p_attempt uuid,p_judgments jsonb,p_proofs jsonb)
returns table(result_id uuid,outcome text) language plpgsql security invoker set search_path='' as $$
declare graded record; sub public.learning_attempts%rowtype; entry jsonb;
begin
 select * into strict graded from public.record_personal_learning_review(p_reviewer,p_attempt,p_judgments);
 select * into strict sub from public.learning_attempts where id=p_attempt and withdrawn_at is null;
 if jsonb_typeof(p_proofs) is distinct from 'array' or jsonb_array_length(p_proofs)>100 then raise exception 'invalid_proofs' using errcode='22023'; end if;
 for entry in select value from jsonb_array_elements(p_proofs) loop
   if not exists (select 1 from public.mastery_criteria m join public.assignment_coverages ac on ac.node_id=m.knowledge_id
     where ac.course_id=sub.course_id and ac.assignment_id=sub.assignment_id
     and m.id=entry->>'id' and m.version=(entry->>'version')::int and m.status='active') then raise exception 'invalid_standard' using errcode='22023'; end if;
   insert into public.work_standard_proofs(result_id,criterion_id,criterion_version,evidence_location,reviewer_id) values(graded.result_id,entry->>'id',(entry->>'version')::int,entry->>'location',p_reviewer);
 end loop;
 return query select graded.result_id,graded.outcome;
end $$;
create or replace function public.supplement_work_proofs(p_reviewer uuid,p_attempt uuid,p_expected_result uuid,p_proofs jsonb)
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
    where ac.course_id=sub.course_id and ac.assignment_id=sub.assignment_id
     and m.id=entry->>'id' and m.version=(entry->>'version')::int and m.status='active')
    then raise exception 'invalid_standard'; end if;
   insert into public.work_standard_proofs(result_id,criterion_id,criterion_version,evidence_location,reviewer_id)
     values(latest.id,entry->>'id',(entry->>'version')::int,entry->>'location',p_reviewer)
     on conflict do nothing;
   if found then added:=added+1; end if;
 end loop;
 return added;
end $$;
