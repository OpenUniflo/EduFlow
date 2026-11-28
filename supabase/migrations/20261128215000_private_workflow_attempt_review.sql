-- A private course stays private. Only the reviewer selected by the learner receives this frozen attempt.
create table public.private_workflow_reviews (
 attempt_id uuid primary key references public.learning_attempts(id) on delete cascade,
 reviewer_id uuid references public.profiles(id), assignment_title text not null,
 criteria jsonb not null, standards jsonb not null
);
create index private_workflow_review_queue on public.private_workflow_reviews(reviewer_id) where reviewer_id is not null;
alter table public.private_workflow_reviews enable row level security;
revoke all on public.private_workflow_reviews from public,anon,authenticated;
grant select,insert,update on public.private_workflow_reviews to service_role;

create function public.freeze_private_workflow_rubric() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.private_workflow_reviews(attempt_id,assignment_title,criteria,standards)
 select new.id,a.title,
   (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('rubric',x.label,'criterionId',g.criterion_id,'version',g.criterion_version)) order by x.pos),'[]')
    from jsonb_array_elements_text(a.acceptance_criteria) with ordinality x(label,pos)
    left join public.personal_learning_goal_criteria g on g.course_id=a.course_id and g.assignment_id=a.id and g.rubric_text=x.label),
   (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'version',m.version,'title',m.title) order by m.id,m.version),'[]')
    from public.mastery_criteria m where m.status='active' and exists(select from public.assignment_coverages ac
      where ac.course_id=a.course_id and ac.assignment_id=a.id and ac.node_id=m.knowledge_id))
 from public.course_assignments a join public.courses c on c.id=a.course_id and c.course_type='personal' and c.owner_user_id=new.user_id
 where a.course_id=new.course_id and a.id=new.assignment_id;
 return new;
end $$;
create trigger freeze_private_workflow_rubric after insert on public.learning_attempts for each row
 when (new.response->>'kind'='workflow') execute function public.freeze_private_workflow_rubric();
revoke all on function public.freeze_private_workflow_rubric() from public,anon,authenticated;

create function public.assign_private_workflow_reviewer(p_owner uuid,p_attempt uuid,p_reviewer uuid) returns void
language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from public.learning_attempts a join public.courses c on c.id=a.course_id
 where a.id=p_attempt and a.user_id=p_owner and a.withdrawn_at is null and c.owner_user_id=p_owner and c.course_type='personal' for update of a;
 if not found or p_reviewer=p_owner or (p_reviewer is not null and not exists(select from public.profiles where id=p_reviewer and role in ('teacher','admin')))
 then raise insufficient_privilege; end if;
 if (select outcome from public.performance_results where attempt_id=p_attempt order by version desc limit 1) is distinct from 'pending'
 then raise exception 'review_closed';end if;
 update public.private_workflow_reviews set reviewer_id=p_reviewer where attempt_id=p_attempt and jsonb_array_length(criteria)>0;
 if not found then raise exception 'frozen_rubric_unavailable'; end if;
end $$;
revoke all on function public.assign_private_workflow_reviewer(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assign_private_workflow_reviewer(uuid,uuid,uuid) to service_role;

create or replace function public.record_personal_learning_review(
  p_reviewer_id uuid,p_attempt_id uuid,p_judgments jsonb
) returns table(result_id uuid,outcome text)
language plpgsql security invoker set search_path = '' as $$
declare
  submission public.learning_attempts%rowtype;
  latest_result public.performance_results%rowtype;
  frozen_criteria jsonb;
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
  select v.criteria into frozen_criteria from public.private_workflow_reviews v
    where v.attempt_id=p_attempt_id and v.reviewer_id=p_reviewer_id for share;
  if frozen_criteria is null then
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('rubric',x.label,'criterionId',g.criterion_id,'version',g.criterion_version)) order by x.position)
    into frozen_criteria from public.course_assignments a join public.courses c on c.id=a.course_id and c.lifecycle='published' and c.course_type='standard'
    cross join lateral jsonb_array_elements_text(a.acceptance_criteria) with ordinality x(label,position)
    left join public.personal_learning_goal_criteria g on g.course_id=a.course_id and g.assignment_id=a.id and g.rubric_text=x.label
    where a.course_id=submission.course_id and a.id=submission.assignment_id;
  end if;
  configured:=jsonb_array_length(frozen_criteria);
  with expected as (
    select x.item->>'rubric' as label,x.position,x.item->>'criterionId' as criterion_id,(x.item->>'version')::int as criterion_version
    from jsonb_array_elements(frozen_criteria) with ordinality x(item,position)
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


-- Independent review may cite a demonstrated standard on any covered Knowledge.
-- Required task coverage remains the criterion for mandatory preparation.
create or replace function public.review_work_and_standards(p_reviewer uuid,p_attempt uuid,p_judgments jsonb,p_proofs jsonb)
returns table(result_id uuid,outcome text) language plpgsql security invoker set search_path='' as $$
declare graded record; sub public.learning_attempts%rowtype; entry jsonb; private_context public.private_workflow_reviews%rowtype;
begin
 select * into strict graded from public.record_personal_learning_review(p_reviewer,p_attempt,p_judgments);
 select * into strict sub from public.learning_attempts where id=p_attempt and withdrawn_at is null;
 if jsonb_typeof(p_proofs) is distinct from 'array' or jsonb_array_length(p_proofs)>100 then raise exception 'invalid_proofs' using errcode='22023'; end if;
 select * into private_context from public.private_workflow_reviews where attempt_id=p_attempt;
 for entry in select value from jsonb_array_elements(p_proofs) loop
   if private_context.attempt_id is not null and (private_context.reviewer_id is distinct from p_reviewer or not exists(
     select from jsonb_array_elements(private_context.standards) s where s->>'id'=entry->>'id' and s->>'version'=entry->>'version'
   )) then raise insufficient_privilege; end if;
   if not exists (select 1 from public.mastery_criteria m join public.assignment_coverages ac on ac.node_id=m.knowledge_id
     where ac.course_id=sub.course_id and ac.assignment_id=sub.assignment_id
     and m.id=entry->>'id' and m.version=(entry->>'version')::int and m.status='active') then raise exception 'invalid_standard' using errcode='22023'; end if;
   insert into public.work_standard_proofs(result_id,criterion_id,criterion_version,evidence_location,reviewer_id,proof_scope) values(graded.result_id,entry->>'id',(entry->>'version')::int,entry->>'location',p_reviewer,case when private_context.attempt_id is null then 'portfolio' else 'course' end);
 end loop;
 return query select graded.result_id,graded.outcome;
end $$;
create view public.pending_private_workflow_reviews with(security_invoker=true) as
select r.attempt_id,r.reviewer_id,r.assignment_title,r.criteria,r.standards,
 a.user_id,a.course_id,a.assignment_id,a.attempt_number,a.submitted_at,p.display_name,
 jsonb_build_object('kind','workflow','runId',a.response->'runId','workflowSnapshot',
   jsonb_build_object('workflowId',a.response#>'{workflowSnapshot,workflowId}','name',a.response#>'{workflowSnapshot,name}',
   'revision',a.response#>'{workflowSnapshot,revision}','definitionHash',a.response#>'{workflowSnapshot,definitionHash}')) as response
from public.private_workflow_reviews r join public.learning_attempts a on a.id=r.attempt_id
join public.profiles p on p.id=a.user_id
join lateral(select outcome from public.performance_results pr where pr.attempt_id=a.id order by pr.version desc limit 1) latest on latest.outcome='pending'
where r.reviewer_id is not null and a.withdrawn_at is null;
revoke all on public.pending_private_workflow_reviews from public,anon,authenticated;
grant select on public.pending_private_workflow_reviews to service_role;
