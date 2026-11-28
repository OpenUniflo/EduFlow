
-- Opt-in study goals over existing Course Knowledge, Assignments and Micro.
create table public.personal_learning_goal_criteria (
  course_id text not null,
  assignment_id text not null,
  criterion_id text not null,
  criterion_version integer not null,
  rubric_text text not null check (length(btrim(rubric_text)) > 0),
  position integer not null check (position >= 0),
  primary key (course_id, assignment_id, criterion_id, criterion_version),
  unique (course_id, assignment_id, rubric_text),
  foreign key (course_id, assignment_id) references public.course_assignments(course_id,id),
  foreign key (criterion_id, criterion_version) references public.mastery_criteria(id,version)
);

create table public.personal_learning_goal_activities (
  course_id text not null,
  assignment_id text not null,
  criterion_id text not null,
  criterion_version integer not null,
  path_id text not null references public.micro_learning_paths(id),
  path_revision integer not null check (path_revision > 0),
  purpose text not null check (purpose in ('example','guided','check')),
  position integer not null check (position >= 0),
  primary key (course_id, assignment_id, criterion_id, criterion_version, path_id),
  foreign key (course_id,assignment_id,criterion_id,criterion_version)
    references public.personal_learning_goal_criteria(course_id,assignment_id,criterion_id,criterion_version)
);

create table public.personal_learning_interactions (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  decision_id uuid not null references public.navigation_decisions(id) on delete cascade,
  event_type text not null check (event_type in ('shown','opened')),
  path_id text references public.micro_learning_paths(id),
  occurred_at timestamptz not null default now(),
  primary key (user_id,event_id),
  check ((event_type='opened')=(path_id is not null))
);

alter table public.personal_learning_goal_criteria enable row level security;
alter table public.personal_learning_goal_activities enable row level security;
alter table public.personal_learning_interactions enable row level security;

revoke all on public.personal_learning_goal_criteria, public.personal_learning_goal_activities, public.personal_learning_interactions from public,anon,authenticated;
grant select,insert,update,delete on public.personal_learning_goal_criteria,public.personal_learning_goal_activities to service_role;
grant select,insert on public.personal_learning_interactions to service_role;

alter table public.navigation_decisions add column personal_learning jsonb;

-- Store versioned, explicit rubric judgments on the formal Result itself.
-- The same learner/assignment lock also serializes withdrawals and ordinary reviews.
create function public.record_personal_learning_review(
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
  select count(*) into configured from public.personal_learning_goal_criteria g
    join public.course_assignments a on a.course_id=g.course_id and a.id=g.assignment_id
    join public.courses c on c.id=g.course_id and c.lifecycle='published'
    where g.course_id=submission.course_id and g.assignment_id=submission.assignment_id
      and (a.acceptance_criteria::jsonb ? g.rubric_text)
    having count(*)=(select jsonb_array_length(a.acceptance_criteria::jsonb) from public.course_assignments a
      where a.course_id=submission.course_id and a.id=submission.assignment_id);
  select count(distinct (g.criterion_id,g.criterion_version)), count(*) filter (where j.passed),
    jsonb_agg(jsonb_build_object('criterionId',g.criterion_id,'version',g.criterion_version,
      'rubric',g.rubric_text,'passed',j.passed,'evidence',btrim(j.evidence)) order by g.position,g.criterion_id)
    into reviewed_count,passed_count,frozen_judgments
    from jsonb_to_recordset(p_judgments) j("criterionId" text,version integer,passed boolean,evidence text)
    join public.personal_learning_goal_criteria g on g.course_id=submission.course_id and g.assignment_id=submission.assignment_id
      and g.criterion_id=j."criterionId" and g.criterion_version=j.version
    join public.mastery_criteria c on c.id=g.criterion_id and c.version=g.criterion_version and c.status='active'
    join public.assignment_coverages ac on ac.course_id=g.course_id and ac.assignment_id=g.assignment_id and ac.node_id=c.knowledge_id
    where j.passed is not null and length(btrim(j.evidence)) between 1 and 2000;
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

-- Authorize alternate activity attribution against the saved owner-scoped decision.
CREATE OR REPLACE FUNCTION public.record_micro_step_attempt_v2(p_user_id uuid, p_path_id text, p_unit_id text, p_step_id text, p_context_course_id text, p_key text, p_response jsonb, p_correct boolean, p_outcome text, p_step_hash text, p_duration integer, p_decision_id uuid, p_expected_step jsonb, p_route_node_ids text[], p_expected_version_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p micro_learning_paths%rowtype; s micro_steps%rowtype; previous micro_step_attempts%rowtype;
  attempt micro_step_attempts%rowtype; effective_course text; refs jsonb; next_number integer;
  completion jsonb; progress user_micro_path_progress%rowtype;
begin
  if p_user_id is null or not exists(select 1 from auth.users where id=p_user_id) then raise exception 'learner_not_found'; end if;
  -- Serialize per learner, including evidence sequence allocation, so historical cutoffs
  -- never acquire a late-committing observation with an earlier sequence.
  perform pg_advisory_xact_lock(hashtextextended('criterion-evidence:'||p_user_id::text,0));
  select * into p from micro_learning_paths where id=p_path_id and status='published' for share;
  select * into s from micro_steps where id=p_step_id and unit_id=p_unit_id for share;
  if p.id is null or s.id is null or not exists(select 1 from micro_units where id=p_unit_id and path_id=p_path_id) then raise exception 'micro_step_not_found'; end if;
  if p_expected_step is distinct from jsonb_build_object('interaction',s.interaction,'kind',s.kind,'revision',p.revision) then
    raise exception 'micro_content_changed' using errcode='40001';
  end if;
  if not exists(select 1 from knowledge_nodes where id=p.knowledge_id and status='active') then raise exception 'knowledge_unavailable'; end if;
  effective_course:=coalesce(p_context_course_id,p.course_id);
  if p.course_id is not null and p.course_id is distinct from effective_course then raise exception 'micro_context_mismatch'; end if;
  if effective_course is not null then
    if not exists(select 1 from courses c where c.id=effective_course and c.lifecycle='published'
      and (c.course_type='standard' or c.owner_user_id=p_user_id)) then raise exception 'course_unavailable'; end if;
    perform assert_personal_route_micro_v2(p_user_id,effective_course,p.knowledge_id,p_expected_version_id,p_route_node_ids);
  elsif p.scope<>'global' then raise exception 'standalone_path_unavailable'; end if;
  select * into previous from micro_step_attempts where user_id=p_user_id and idempotency_key=p_key;
  if previous.id is not null then
    if previous.path_id<>p_path_id or previous.unit_id<>p_unit_id or previous.step_id<>p_step_id
      or previous.response is distinct from p_response
      or previous.course_id is distinct from p_context_course_id
      or previous.decision_id is distinct from p_decision_id then raise exception 'micro_idempotency_conflict' using errcode='23505'; end if;
    select to_jsonb(x) into completion from user_micro_path_progress x where x.user_id=p_user_id and x.path_id=p_path_id;
    return jsonb_build_object('attempt',to_jsonb(previous),'progress',completion,'duplicate',true);
  end if;
  if p_decision_id is not null and not exists(select 1 from navigation_decisions d where d.id=p_decision_id
    and d.user_id=p_user_id and d.course_id=effective_course
    and ((d.selected_action->>'kind'='micro' and d.selected_action->>'resourceId'=p_path_id
          and d.selected_action->>'knowledgeId'=p.knowledge_id)
      or exists (
        select 1 from jsonb_array_elements(d.personal_learning) as goal(plan)
        cross join lateral jsonb_array_elements(goal.plan->'current'->'activities') as option(activity)
        where goal.plan->'current'->>'nodeId'=p.knowledge_id and option.activity->>'pathId'=p_path_id
          and option.activity->'revision'=to_jsonb(p.revision)
      ))) then
    raise exception 'recommendation_action_mismatch' using errcode='42501';
  end if;
  -- An old/completed step is review, not a new formal observation.
  if exists(select 1 from user_micro_unit_progress u where u.user_id=p_user_id and u.unit_id=p_unit_id and u.completed_step_ids ? p_step_id) then
    select * into progress from user_micro_path_progress where user_id=p_user_id and path_id=p_path_id;
    return jsonb_build_object('attempt',null,'progress',to_jsonb(progress),'duplicate',true);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('criterionId',c.id,'version',c.version) order by c.id),'[]'::jsonb) into refs
    from micro_step_criteria m join mastery_criteria c on c.id=m.criterion_id and c.version=m.criterion_version
    where m.step_id=p_step_id and m.purpose='evidence' and c.status='active' and c.knowledge_id=p.knowledge_id
      and p_outcome in ('correct','incorrect');
  select coalesce(max(a.attempt_number),0)+1 into next_number from micro_step_attempts a where a.user_id=p_user_id and a.path_id=p_path_id and a.step_id=p_step_id;
  insert into micro_step_attempts(user_id,course_id,knowledge_id,path_id,unit_id,step_id,path_revision,step_hash,criterion_refs,
    interaction_type,attempt_number,idempotency_key,response,outcome,completion_accepted,client_duration_ms,decision_id)
  values(p_user_id,effective_course,p.knowledge_id,p_path_id,p_unit_id,p_step_id,p.revision,p_step_hash,refs,
    coalesce(s.interaction->>'type','instruction'),next_number,p_key,p_response,p_outcome,p_correct,p_duration,p_decision_id) returning * into attempt;
  if effective_course is not null then
    insert into user_course_states(user_id,course_id,is_active,updated_at) values(p_user_id,effective_course,true,now())
      on conflict(user_id,course_id) do update set is_active=true,updated_at=excluded.updated_at;
  end if;
  if p_correct then
    perform * from record_micro_step_completion_v2(p_user_id,p_path_id,p_unit_id,p_step_id,effective_course,p_route_node_ids,p_expected_version_id);
  end if;
  select to_jsonb(x) into completion from user_micro_path_progress x where x.user_id=p_user_id and x.path_id=p_path_id;
  return jsonb_build_object('attempt',to_jsonb(attempt),'progress',completion,'duplicate',false);
end $function$;

revoke all on function public.record_micro_step_completion_v2(uuid,text,text,text,text,text[],uuid) from public,anon,authenticated;
grant execute on function public.record_micro_step_completion_v2(uuid,text,text,text,text,text[],uuid) to service_role;
