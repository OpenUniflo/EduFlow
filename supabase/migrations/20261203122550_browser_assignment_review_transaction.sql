begin;

create function public.record_browser_assignment_review(
  p_learner_user_id uuid,
  p_course_id text,
  p_assignment_id text,
  p_idempotency_key text,
  p_response jsonb
) returns table(attempt_id uuid, result_id uuid, outcome text, duplicate boolean)
language plpgsql security invoker set search_path = '' as $$
begin
  -- The ordinary Attempt writer uses this same lock. Keep the course membership
  -- required by its foreign key inside the explicit review submission transaction.
  perform pg_advisory_xact_lock(hashtextextended(
    p_learner_user_id::text || ':' || p_course_id || ':' || p_assignment_id, 0
  ));
  if exists (
    select 1 from public.user_assignment_states
    where user_id = p_learner_user_id and course_id = p_course_id and assignment_id = p_assignment_id
      and status in ('submitted', 'accepted')
  ) and not exists (
    select 1 from public.learning_attempts
    where user_id = p_learner_user_id and course_id = p_course_id and assignment_id = p_assignment_id
      and idempotency_key = p_idempotency_key
  ) then
    raise exception 'assignment_review_already_submitted' using errcode = '23514';
  end if;

  insert into public.user_course_states (user_id, course_id, is_active)
  values (p_learner_user_id, p_course_id, true)
  on conflict (user_id, course_id) do nothing;

  return query select * from public.record_conversation_assignment_attempt(
    p_learner_user_id, p_course_id, p_assignment_id, p_idempotency_key, p_response,
    'pending', null, jsonb_build_object('message', '已提交，等待老师审查。'), 'manual'
  );
end;
$$;

revoke all on function public.record_browser_assignment_review(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_browser_assignment_review(uuid, text, text, text, jsonb) to service_role;

commit;
