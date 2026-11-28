create or replace function public.record_personal_learning_review(
  p_reviewer_id uuid,p_attempt_id uuid,p_judgments jsonb
) returns table(result_id uuid,outcome text)
language plpgsql security invoker set search_path = '' as $$
declare
  submission public.learning_attempts%rowtype;
  latest_result public.performance_results%rowtype;
  configured integer;
  reviewed_count integer;
  passed_count integer;
  frozen_judgments jsonb;
  new_result uuid;
  new_outcome text;
begin
  if not exists(select 1 from public.profiles where id=p_reviewer_id and role in ('admin','teacher')) then
    raise exception 'Reviewer authority required' using errcode='42501';
  end if;
  select * into submission from public.learning_attempts where id=p_attempt_id;
  if not found then raise exception 'formal_attempt_not_found' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(submission.user_id::text || ':' || submission.course_id || ':' || submission.assignment_id,0));
  select * into submission from public.learning_attempts where id=p_attempt_id and withdrawn_at is null for update;
  if not found then raise exception 'formal_attempt_not_found' using errcode='P0002'; end if;
  if submission.user_id=p_reviewer_id then raise exception 'Independent reviewer required' using errcode='42501'; end if;
  select * into latest_result from public.performance_results where attempt_id=p_attempt_id order by version desc limit 1;
  if not found or latest_result.outcome <> 'pending' then
    raise exception 'Only pending attempts can be reviewed' using errcode='23514';
  end if;

  if jsonb_typeof(p_judgments) is distinct from 'array' then
    raise exception 'invalid_rubric_judgments' using errcode='22023';
  end if;
  if jsonb_array_length(p_judgments) not between 1 and 30 then
    raise exception 'invalid_rubric_judgments' using errcode='22023';
  end if;
  select jsonb_array_length(a.acceptance_criteria) into configured from public.course_assignments a
    join public.courses c on c.id=a.course_id and c.lifecycle='published' and c.course_type='standard'
    where a.course_id=submission.course_id and a.id=submission.assignment_id for share of a;
  with expected as (
    select x.label,x.position,g.criterion_id,g.criterion_version from public.course_assignments a
    cross join lateral jsonb_array_elements_text(a.acceptance_criteria) with ordinality x(label,position)
    left join public.personal_learning_goal_criteria g on g.course_id=a.course_id and g.assignment_id=a.id and g.rubric_text=x.label
    where a.course_id=submission.course_id and a.id=submission.assignment_id
  )
  select count(distinct e.label),count(*) filter(where j.passed),
    jsonb_agg(jsonb_strip_nulls(jsonb_build_object('criterionId',e.criterion_id,'version',e.criterion_version,
      'rubric',e.label,'passed',j.passed,'evidence',btrim(j.evidence))) order by e.position)
    into reviewed_count,passed_count,frozen_judgments
  from expected e join jsonb_to_recordset(p_judgments) j("criterionId" text,version integer,rubric text,passed boolean,evidence text)
    on (j.rubric=e.label or (j.rubric is null and j."criterionId"=e.criterion_id))
    and j."criterionId" is not distinct from e.criterion_id and j.version is not distinct from e.criterion_version
  where j.passed is not null and length(btrim(j.evidence)) between 1 and 2000
    and (e.criterion_id is null or exists(select 1 from public.mastery_criteria m join public.assignment_coverages ac on m.knowledge_id=ac.node_id
      where m.id=e.criterion_id and m.version=e.criterion_version and m.status='active' and ac.assignment_id=submission.assignment_id and ac.course_id=submission.course_id));
  if coalesce(configured,0)=0 or reviewed_count<>configured or jsonb_array_length(p_judgments)<>configured then
    raise exception 'invalid_rubric_judgments' using errcode='22023';
  end if;
  if passed_count=configured then
    select r.result_id into new_result from public.record_manual_assignment_review(
      submission.user_id,submission.course_id,submission.assignment_id,p_reviewer_id,p_attempt_id
    ) r;
    update public.performance_results set feedback=feedback || jsonb_build_object('criterionReview',frozen_judgments)
      where id=new_result;
    new_outcome:='passed';
  else
    new_outcome:='failed';
    insert into public.performance_results(attempt_id,user_id,course_id,assignment_id,version,outcome,score,feedback,evaluator_kind,evaluated_by)
      values(p_attempt_id,submission.user_id,submission.course_id,submission.assignment_id,latest_result.version+1,new_outcome,
        passed_count::numeric/configured,jsonb_build_object('code','criterion_review_needs_revision','criterionReview',frozen_judgments),
        'manual',p_reviewer_id) returning id into new_result;
    insert into public.learning_events(user_id,event_type,course_id,assignment_id,attempt_id,result_id,payload)
      values(submission.user_id,'assignment_reviewed',submission.course_id,submission.assignment_id,p_attempt_id,new_result,
        jsonb_build_object('outcome',new_outcome,'reviewedBy',p_reviewer_id));
    update public.user_assignment_states set status='needs_revision',progress=50,accepted_at=null,updated_at=now()
      where user_id=submission.user_id and course_id=submission.course_id and assignment_id=submission.assignment_id and status='submitted';
  end if;
  return query select new_result,new_outcome;
end $$;
revoke all on function public.record_personal_learning_review(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.record_personal_learning_review(uuid,uuid,jsonb) to service_role;

