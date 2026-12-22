-- Attempt.step_hash previously included interaction, kind and revision only.
-- Never derive an earlier body from today's step or rewrite accepted attempts.
create table private.micro_revision_proofs (
  attempt_id uuid primary key references public.micro_step_attempts(id) on delete cascade,
  source_course_id text,
  content_digest bytea not null,
  rule_digest bytea not null
);
revoke all on private.micro_revision_proofs from public,anon,authenticated,service_role;

-- Fingerprints exclude order, duration and publication timestamps. Stable IDs,
-- source scope and revision are checked separately. Keep assessment content private.
create view private.micro_step_versions as
select p.knowledge_id,p.course_id,p.id path_id,p.revision path_revision,u.id unit_id,s.id step_id,
  sha256(convert_to(jsonb_build_array('v1',u.title,u.description,s.kind,s.title,s.content,
    s.success_feedback,s.retry_feedback,s.transition)::text,'UTF8')) content_digest,
  sha256(convert_to(jsonb_build_array('v1',p.mode,p.required,u.required,s.interaction,
    (select jsonb_agg(jsonb_build_array(c.criterion_id,c.criterion_version,c.purpose)
      order by c.criterion_id,c.criterion_version,c.purpose) from public.micro_step_criteria c
      where c.step_id=s.id))::text,'UTF8')) rule_digest
from public.micro_learning_paths p
join public.micro_units u on u.path_id=p.id
join public.micro_steps s on s.unit_id=u.id
where p.status='published' and p.mode='learn'
  and (s.interaction->>'type') is distinct from 'h5p';
revoke all on private.micro_step_versions from public,anon,authenticated,service_role;

create function private.capture_micro_revision_proof() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.micro_revision_proofs(attempt_id,source_course_id,content_digest,rule_digest)
  select new.id,v.course_id,v.content_digest,v.rule_digest
  from private.micro_step_versions v where (v.knowledge_id,v.path_id,v.path_revision,v.unit_id,v.step_id)=
    (new.knowledge_id,new.path_id,new.path_revision,new.unit_id,new.step_id);
  return new;
end $$;
revoke all on function private.capture_micro_revision_proof() from public,anon,authenticated,service_role;
create trigger capture_micro_revision_proof after insert on public.micro_step_attempts
for each row when (new.completion_accepted) execute function private.capture_micro_revision_proof();

-- Audit only. An otherwise matching action run is not an ordinary Learn credit.
create view private.micro_progress_review as
select a.id attempt_id, a.user_id,a.knowledge_id,a.path_id,a.unit_id,a.step_id,
  a.path_revision source_revision,v.path_revision target_revision,a.occurred_at,
  case
    when not a.completion_accepted then 'not-accepted'
    when a.action_run_id is not null then 'action'
    when f.attempt_id is null then 'unverified'
    when v.step_id is null then 'unavailable'
    when f.source_course_id is distinct from v.course_id then 'scope-changed'
    when f.content_digest<>v.content_digest or f.rule_digest<>v.rule_digest then 'changed'
    when a.path_revision=v.path_revision then 'exact'
    when a.path_revision<v.path_revision then 'compatible'
    else 'future'
  end as decision
from public.micro_step_attempts a
left join private.micro_revision_proofs f on f.attempt_id=a.id
left join private.micro_step_versions v on (v.knowledge_id,v.path_id,v.unit_id,v.step_id)=
  (a.knowledge_id,a.path_id,a.unit_id,a.step_id);
revoke all on private.micro_progress_review from public,anon,authenticated,service_role;
