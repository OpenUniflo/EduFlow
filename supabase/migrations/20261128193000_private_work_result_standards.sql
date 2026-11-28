alter table public.work_standard_proofs add column proof_scope text not null default 'portfolio' check(proof_scope in ('course','portfolio'));
create function public.project_private_work_result() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.feedback->>'evaluatorKind'='ai' and new.evaluator_kind='ai' and new.outcome in ('failed','passed') then
   insert into public.work_standard_proofs(result_id,criterion_id,criterion_version,evidence_location,recorded_at,proof_scope)
   select new.id, s->>'id',(s->>'version')::int,left(btrim(j->>'quote'),2000),new.evaluated_at,'course'
   from public.personal_work_proposals d cross join lateral jsonb_array_elements(d.standards) s
   cross join lateral jsonb_array_elements(new.feedback->'criteria') j
   where d.course_id=new.course_id and d.assignment_id=new.assignment_id and d.owner_id=new.user_id
   and s->>'title'=j->>'criterion' and j->'validated'='true'::jsonb and j->'passed'='true'::jsonb and length(btrim(j->>'quote'))>0
   on conflict do nothing;
 end if;
 return new;
end $$;
revoke all on function public.project_private_work_result() from public,anon,authenticated;
create trigger private_course_work_result after insert on public.performance_results for each row execute function public.project_private_work_result();
