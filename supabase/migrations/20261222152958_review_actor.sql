-- Do not guess the original reviewer of pre-migration submissions.
-- Preserve attribution across withdrawal and membership/ownership changes.
create table private.class_review_log (
  submission_id uuid primary key,
  reviewer_id uuid not null,
  reviewed_at timestamptz not null,
  decision text not null check (decision in ('accepted','needs_revision')),
  feedback text not null,
  release_id uuid not null,
  criteria jsonb not null
);
revoke all on private.class_review_log from public,anon,authenticated,service_role;

create or replace function public.review_class_submission(
  p_actor uuid,p_submission uuid,p_status text,p_feedback text
) returns table(submission_id uuid,submission_status text,submission_feedback text)
language plpgsql security definer set search_path='' as $$
declare
  submission public.class_task_submissions%rowtype;
  saved public.class_task_submissions%rowtype;
begin
  if p_status is null or p_status not in ('accepted','needs_revision') then
    raise exception 'invalid_review_status' using errcode='22023';
  end if;
  if p_feedback is null or length(trim(p_feedback))=0 then
    raise exception 'invalid_review_feedback' using errcode='22023';
  end if;
  select s.* into submission
  from public.class_task_submissions s
  join public.class_task_deliveries d on d.id=s.delivery_id
  join public.class_task_releases r on r.id=d.release_id
  join public.teaching_classes c on c.id=r.class_id
  join public.profiles p on p.id=c.teacher_id and p.role in ('teacher','admin')
  where s.id=p_submission and c.teacher_id=p_actor
  for update of s for share of c,p,d,r;
  if submission.id is null then raise insufficient_privilege; end if;
  if submission.withdrawn_at is not null then
    raise exception 'class_submission_withdrawn' using errcode='23514';
  end if;
  if submission.status <> 'submitted' then
    raise exception 'class_submission_already_reviewed' using errcode='23505';
  end if;
  update public.class_task_submissions s
  set status=p_status,feedback=p_feedback
  where s.id=submission.id
  returning s.* into saved;
  insert into private.class_review_log(submission_id,reviewer_id,reviewed_at,decision,feedback,release_id,criteria)
    select saved.id,p_actor,saved.reviewed_at,saved.status,saved.feedback,r.id,
      jsonb_strip_nulls(jsonb_build_object('acceptanceCriteria',r.requirements->'acceptanceCriteria',
        'rubric',r.requirements->'rubric','guidance',r.requirements->'guidance'))
    from public.class_task_deliveries d join public.class_task_releases r on r.id=d.release_id
    where d.id=saved.delivery_id;
  if not found then raise serialization_failure; end if;
  submission_id:=saved.id; submission_status:=saved.status; submission_feedback:=saved.feedback;
  return next;
end $$;
revoke all on function public.review_class_submission(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_class_submission(uuid,uuid,text,text) to service_role;
