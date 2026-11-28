-- Snapshot assessment purpose when the server records the attempt.
alter table public.micro_step_attempts add column assessment_context text not null default 'unknown'
 check(assessment_context in ('independent','practice','unknown'));
create function public.freeze_micro_assessment_context() returns trigger language plpgsql security definer set search_path='' as $$
begin
 new.assessment_context:=case when exists(
   select from public.micro_steps s join public.micro_units u on u.id=s.unit_id
   join public.micro_learning_paths p on p.id=u.path_id
   where s.id=new.step_id and p.id=new.path_id and p.revision=new.path_revision and p.status='published'
   and s.kind='check' and s.interaction is not null and jsonb_array_length(new.criterion_refs)>0
   and not exists(select from public.micro_steps other join public.micro_units ou on ou.id=other.unit_id
                  where ou.path_id=p.id and other.id<>s.id)
 ) then 'independent' else 'practice' end;
 return new;
end $$;
revoke all on function public.freeze_micro_assessment_context() from public,anon,authenticated;
create trigger freeze_micro_assessment_context before insert on public.micro_step_attempts for each row execute function public.freeze_micro_assessment_context();
-- Historic decisions can establish an earlier check definition, even for a self-selected attempt.
update public.micro_step_attempts a set assessment_context='independent'
where jsonb_array_length(a.criterion_refs)>0 and exists(
 select from public.navigation_decisions d cross join lateral jsonb_array_elements(d.personal_learning) g
 cross join lateral jsonb_array_elements(g->'steps') s cross join lateral jsonb_array_elements(s->'activities') v
 where d.course_id=a.course_id and d.decided_at<=a.occurred_at
 and v->>'purpose'='check' and v->>'pathId'=a.path_id and (v->>'revision')::integer=a.path_revision
 and a.criterion_refs @> jsonb_build_array(jsonb_build_object('criterionId',s->>'criterionId','version',s->'version'))
);
