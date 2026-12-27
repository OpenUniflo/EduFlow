-- One attempt lock across claim, handoff, failure and finalization. Take it
-- before the assignment/attempt locks shared with withdrawal and teacher
-- review, and before any run lock. A handoff is permanent for this receipt.
create function private.lock_assignment_ai_state(
  actor uuid, receipt uuid, out phase text,
  out assessment public.performance_results, out execution public.assignment_ai_evaluations
) language plpgsql security invoker set search_path='' as $$
declare item public.learning_attempts;
begin
  phase := 'unavailable';
  if actor is null or receipt is null or not exists(
    select from public.learning_attempts a where a.id=receipt and a.user_id=actor
  ) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('assignment-ai-eval:'||receipt::text,0));
  begin
    item:=private.lock_current_attempt(receipt);
  exception when no_data_found or sqlstate 'PT409' then
    return;
  end;
  if item.user_id is distinct from actor then return; end if;
  perform from public.courses c join public.course_assignments a on a.course_id=c.id
    where c.id=item.course_id and a.id=item.assignment_id and c.lifecycle='published'
      and not c.class_scoped and (c.course_type<>'personal' or c.owner_user_id=actor)
    for share of c,a;
  if not found then return; end if;

  select * into assessment from public.performance_results r
    where r.attempt_id=receipt and r.user_id=actor and r.course_id=item.course_id
      and r.assignment_id=item.assignment_id order by r.version desc limit 1 for share;
  if not found then return; end if;
  if not exists(select from public.performance_results r where r.attempt_id=receipt and r.user_id=actor
      and r.version=1 and r.outcome='pending' and r.evaluator_kind='ai') then
    phase:='not_ai'; return;
  end if;
  if assessment.outcome<>'pending' then phase:='final'; return; end if;
  if assessment.evaluator_kind<>'ai' then phase:='not_ai'; return; end if;

  select * into execution from public.assignment_ai_evaluations e
    where e.attempt_id=receipt and e.user_id=actor and e.course_id=item.course_id
      and e.assignment_id=item.assignment_id
    order by (e.status='handed_off') desc,e.started_at desc,e.id desc limit 1 for update;
  phase:=case when execution.status='handed_off' then 'handed_off' else 'pending' end;
end $$;
revoke all on function private.lock_assignment_ai_state(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.claim_assignment_ai_evaluation(
  p_user_id uuid, p_attempt_id uuid
) returns table(status text, run_id uuid, attempt_id uuid, result_id uuid, outcome text, error_code text)
language plpgsql security definer set search_path='' as $$
declare
  current_state record;
  latest public.performance_results;
  last_run public.assignment_ai_evaluations;
  user_requests integer; practice_requests integer; started timestamptz;
begin
  select * into current_state from private.lock_assignment_ai_state(p_user_id,p_attempt_id);
  latest:=current_state.assessment;
  last_run:=current_state.execution;
  status:=current_state.phase; attempt_id:=p_attempt_id;
  if status in ('final','not_ai') then result_id:=latest.id; outcome:=latest.outcome; end if;
  if status='handed_off' then run_id:=last_run.id; end if;
  if status<>'pending' then return next; return; end if;
  -- Use lock-time rather than transaction start. Do not give an expired
  -- worker another chance to write once its successor has been claimed.
  started:=clock_timestamp();
  if last_run.status='succeeded' or (last_run.status='running' and last_run.started_at>started-interval '3 minutes') then
    status:='in_progress'; run_id:=last_run.id; return next; return;
  end if;
  if last_run.status='failed' and last_run.error_code='attempt_withdrawn' then
    status:='unavailable'; run_id:=last_run.id; return next; return;
  end if;
  if exists(select from public.courses c where c.id=latest.course_id and c.course_type='personal')
      and not private.personal_attempt_current(p_attempt_id) then
    status:='terms_changed'; return next; return;
  end if;
  select count(*),count(*) filter(where e.course_id=latest.course_id and e.assignment_id=latest.assignment_id)
    into user_requests,practice_requests from public.assignment_ai_evaluations e
    where e.user_id=p_user_id and e.status<>'handed_off' and e.created_at>started-interval '10 minutes';
  if user_requests>=20 or practice_requests>=8 then status:='rate_limited'; return next; return; end if;

  update public.assignment_ai_evaluations e set status='failed',error_code='claim_expired',completed_at=started
    where e.attempt_id=p_attempt_id and e.user_id=p_user_id and e.status='running';
  insert into public.assignment_ai_evaluations(attempt_id,user_id,course_id,assignment_id,status,started_at,created_at)
    values(p_attempt_id,p_user_id,latest.course_id,latest.assignment_id,'running',started,started)
    returning id into run_id;
  status:='claimed'; return next;
end $$;

create or replace function public.handoff_assignment_ai_evaluation(
  p_user_id uuid, p_attempt_id uuid
) returns text language plpgsql security definer set search_path='' as $$
declare current_state record; latest public.performance_results; handed timestamptz;
begin
  select * into current_state from private.lock_assignment_ai_state(p_user_id,p_attempt_id);
  if current_state.phase<>'pending' then return current_state.phase; end if;
  latest:=current_state.assessment;
  handed:=clock_timestamp();
  insert into public.assignment_ai_evaluations(attempt_id,user_id,course_id,assignment_id,status,started_at,completed_at,created_at)
    values(p_attempt_id,p_user_id,latest.course_id,latest.assignment_id,'handed_off',handed,handed,handed);
  return 'handed_off';
end $$;

create or replace function public.fail_assignment_ai_evaluation(
  p_user_id uuid, p_run_id uuid, p_error_code text
) returns boolean language plpgsql security definer set search_path='' as $$
declare receipt uuid; current_state record; active public.assignment_ai_evaluations;
begin
  select e.attempt_id into receipt from public.assignment_ai_evaluations e where e.id=p_run_id and e.user_id=p_user_id;
  if not found then return false; end if;
  select * into current_state from private.lock_assignment_ai_state(p_user_id,receipt);
  active:=current_state.execution;
  if current_state.phase<>'pending' or active.id is distinct from p_run_id or active.status<>'running' then
    return false;
  end if;
  update public.assignment_ai_evaluations
    set status='failed',error_code=left(coalesce(p_error_code,'unknown'),120),completed_at=clock_timestamp()
    where id=active.id and status='running';
  return found;
end $$;

-- Keep the existing grade, original coverage, evidence, ordinary/Action and
-- mastery transaction intact. Only replace its pre-lock reads and decision.
do $migration$
declare
  body text:=pg_get_functiondef('public.record_assignment_ai_evaluation(uuid,uuid,text,numeric,jsonb,text,text)'::regprocedure);
  first_read text:='  select * into run_record from assignment_ai_evaluations';
  grade text:='  select coalesce(max(pr.version),0)+1 into next_version';
  guard text:=$body$  declare current_state record; receipt uuid;
  begin
    select e.attempt_id into receipt from public.assignment_ai_evaluations e where e.id=p_run_id and e.user_id=p_user_id;
    if not found then raise exception 'ai_evaluation_run_unavailable' using errcode='P0002'; end if;
    select * into current_state from private.lock_assignment_ai_state(p_user_id,receipt);
    run_record:=current_state.execution;
    if current_state.phase<>'pending' or run_record.id is distinct from p_run_id or run_record.status<>'running' then
      raise exception 'ai_evaluation_changed' using errcode='PT409';
    end if;
    select * into strict attempt_record from public.learning_attempts where id=receipt and user_id=p_user_id;
    now_at:=clock_timestamp();
  end;

$body$;
begin
  if strpos(body,first_read)=0 or strpos(body,grade)<=strpos(body,first_read) or
      strpos(body,'if attempt_record.action_run_id is null then insert into user_assignment_states')=0 or
      strpos(body,'from private.review_coverage(attempt_record.id) ac')=0 then
    raise exception 'Unexpected AI result transaction';
  end if;
  execute substr(body,1,strpos(body,first_read)-1)||guard||substr(body,strpos(body,grade));
end $migration$;
