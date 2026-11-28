create table public.work_standard_proofs (
  result_id uuid not null references public.performance_results(id) on delete cascade,
  criterion_id text not null, criterion_version integer not null,
  evidence_location text not null check(length(btrim(evidence_location)) between 1 and 2000),
  primary key(result_id,criterion_id,criterion_version),
  foreign key(criterion_id,criterion_version) references public.mastery_criteria(id,version)
);
alter table public.work_standard_proofs enable row level security;
revoke all on public.work_standard_proofs from public,anon,authenticated;
grant select,insert on public.work_standard_proofs to service_role;
grant select on public.work_standard_proofs to authenticated;
create policy own_proof on public.work_standard_proofs for select to authenticated using
  (exists(select 1 from public.performance_results r where r.id=result_id and r.user_id=auth.uid()));
create function public.review_work_and_standards(p_reviewer uuid,p_attempt uuid,p_judgments jsonb,p_proofs jsonb)
returns table(result_id uuid,outcome text) language plpgsql security invoker set search_path='' as $$
declare graded record; sub public.learning_attempts%rowtype; entry jsonb;
begin
 select * into strict graded from public.record_personal_learning_review(p_reviewer,p_attempt,p_judgments);
 select * into strict sub from public.learning_attempts where id=p_attempt and withdrawn_at is null;
 if jsonb_typeof(p_proofs) is distinct from 'array' or jsonb_array_length(p_proofs)>100 then raise exception 'invalid_proofs' using errcode='22023'; end if;
 for entry in select value from jsonb_array_elements(p_proofs) loop
   if not exists (select 1 from public.mastery_criteria m join public.assignment_coverages ac on ac.node_id=m.knowledge_id
     where ac.required and ac.role='assess' and ac.course_id=sub.course_id and ac.assignment_id=sub.assignment_id
     and m.id=entry->>'id' and m.version=(entry->>'version')::int and m.status='active') then raise exception 'invalid_standard' using errcode='22023'; end if;
   insert into public.work_standard_proofs values(graded.result_id,entry->>'id',(entry->>'version')::int,entry->>'location');
 end loop;
 return query select graded.result_id,graded.outcome;
end $$;
revoke all on function public.review_work_and_standards(uuid,uuid,jsonb,jsonb) from public,authenticated,anon;
grant execute on function public.review_work_and_standards(uuid,uuid,jsonb,jsonb) to service_role;
