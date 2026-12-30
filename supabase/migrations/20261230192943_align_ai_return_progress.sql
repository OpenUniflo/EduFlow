-- A formal return replaces pending progress, just as a manual return does.
-- Retain the original claim lock, action isolation and acceptance protection.
do $upgrade$
declare
  body text := pg_get_functiondef('public.record_assignment_ai_evaluation(uuid,uuid,text,numeric,jsonb,text,text)'::regprocedure);
  old text := 'progress=greatest(user_assignment_states.progress,excluded.progress),';
begin
  if cardinality(string_to_array(body,old))<>2 or
     strpos(body,'private.lock_assignment_ai_state(p_user_id,receipt)')=0 or
     strpos(body,'if attempt_record.action_run_id is null then insert into user_assignment_states')=0 or
     strpos(body,$check$case p_outcome when 'passed' then 100 else 50 end$check$)=0 then
    raise exception 'Unexpected AI result transaction';
  end if;
  execute replace(body,old,$new$progress=case when user_assignment_states.status='submitted'
      and user_assignment_states.progress=75 and p_outcome='failed' then excluded.progress
      else greatest(user_assignment_states.progress,excluded.progress) end,$new$);

  -- Repair only the currently authorized, proven pending -> AI return.
  -- The receipt projection matches frozen or live terms and the exact
  -- personal task. Start can use a live standard task only without a pin
  -- or an issued edition; never substitute it for a missing frozen version.
  update public.user_assignment_states s set progress=50
  where s.status='needs_revision' and s.progress=75 and s.accepted_at is null
    and exists (
      select from public.user_course_states u
      join public.courses c on c.id=u.course_id
      cross join lateral public.learner_practice_facts(u.user_id,array[u.course_id]) f
      join lateral (
        select t.id,t.submitted_at from public.learning_attempts t
        where (t.user_id,t.course_id,t.assignment_id)=(u.user_id,u.course_id,f.assignment_id)
          and t.action_run_id is null and t.withdrawn_at is null
        order by t.attempt_number desc,t.id desc limit 1
      ) a on a.submitted_at=f.submitted_at
      join public.performance_results first_result on first_result.attempt_id=a.id
        and first_result.version=1 and first_result.outcome='pending' and first_result.evaluator_kind='ai'
      join public.performance_results r on r.attempt_id=a.id and r.version=2
        and r.outcome='failed' and r.evaluator_kind='ai' and r.evaluated_at=f.reviewed_at
      join public.assignment_ai_evaluations e on e.attempt_id=a.id
        and e.status='succeeded' and e.error_code is null and e.completed_at=r.evaluated_at
      where (u.user_id,u.course_id)=(s.user_id,s.course_id) and u.is_active
        and (f.course_id,f.assignment_id)=(s.course_id,s.assignment_id)
        and f.matched and f.attempt_present and f.result_outcome='failed' and f.state_status=s.status
        and f.submitted_at=s.submitted_at and f.reviewed_at=s.updated_at
        and ((f.task_term in ('submitted','accepted') and f.attempt_term=f.task_term)
          or (f.original_platform and f.task_term is null and f.attempt_term is null))
        and ((c.course_type='standard' and (
          exists (select from private.platform_enrollments p
            where (p.student_id,p.course_id,p.revision)=(s.user_id,s.course_id,f.revision))
          or (c.revision=f.revision
            and not exists (select from private.platform_enrollments p
              where (p.student_id,p.course_id)=(s.user_id,s.course_id))
            and not exists (select from private.platform_editions d
              where (d.course_id,d.revision)=(s.course_id,f.revision)))))
          or (c.course_type='personal' and c.owner_user_id=s.user_id and c.revision=f.revision))
        and (first_result.user_id,first_result.course_id,first_result.assignment_id)=(s.user_id,s.course_id,s.assignment_id)
        and (r.user_id,r.course_id,r.assignment_id)=(s.user_id,s.course_id,s.assignment_id)
        and (e.user_id,e.course_id,e.assignment_id)=(s.user_id,s.course_id,s.assignment_id)
        and not exists (select from public.performance_results later where later.attempt_id=a.id and later.version>r.version)
    );
end $upgrade$;
