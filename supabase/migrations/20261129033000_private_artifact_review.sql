-- Freeze the same versioned rubric for a learner's other formal work formats.
-- Reviewer selection and the pending-attempt checks remain scoped to each submission.
create trigger freeze_private_artifact_rubric after insert on public.learning_attempts
for each row when (new.response->>'kind' in ('answer','code','trace'))
execute function public.freeze_private_workflow_rubric();

create or replace view public.pending_private_workflow_reviews with (security_invoker=true) as
select r.attempt_id,r.reviewer_id,r.assignment_title,r.criteria,r.standards,
       a.user_id,a.course_id,a.assignment_id,a.attempt_number,a.submitted_at,p.display_name,
       case when a.response->>'kind'='workflow' then
         jsonb_build_object('kind','workflow','runId',a.response->'runId','workflowSnapshot',
           jsonb_build_object('workflowId',a.response#>'{workflowSnapshot,workflowId}',
                              'name',a.response#>'{workflowSnapshot,name}',
                              'revision',a.response#>'{workflowSnapshot,revision}',
                              'definitionHash',a.response#>'{workflowSnapshot,definitionHash}'))
       else a.response end as response
from public.private_workflow_reviews r
join public.learning_attempts a on a.id=r.attempt_id
join public.profiles p on p.id=a.user_id
join lateral (
  select pr.outcome from public.performance_results pr where pr.attempt_id=a.id
  order by pr.version desc limit 1
) latest on latest.outcome='pending'
where r.reviewer_id is not null and a.withdrawn_at is null;
