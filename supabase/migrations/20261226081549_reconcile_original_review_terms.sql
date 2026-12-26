-- Work criteria preserve their published binding. Class criteria are plain text.
-- Reject a damaged rubric as a whole without raising on a scalar in a batch read.
create function private.review_label(value jsonb) returns text
language sql immutable security invoker set search_path=''
return case when jsonb_typeof(value)='string' and
  btrim(value#>>'{}',U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>''
  then value#>>'{}' end;

create function private.valid_class_review_basis(requirements jsonb) returns boolean
language sql immutable security invoker set search_path=''
return private.review_label(requirements->'title') is not null
  and case when jsonb_typeof(requirements->'acceptanceCriteria')='array'
    then jsonb_array_length(requirements->'acceptanceCriteria') between 1 and 100
      and not exists(select from jsonb_array_elements(requirements->'acceptanceCriteria') criterion
        where private.review_label(criterion) is null)
    else false end;

create function private.valid_work_criteria(criteria jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare criterion jsonb; version_number numeric;
begin
  if jsonb_typeof(criteria) is distinct from 'array' then return false; end if;
  if jsonb_array_length(criteria) not between 1 and 100 then return false; end if;
  for criterion in select * from jsonb_array_elements(criteria) loop
    if jsonb_typeof(criterion)<>'object' or private.review_label(criterion->'rubric') is null then return false; end if;
    if criterion-array['rubric','criterionId','version']<>'{}'::jsonb then return false; end if;
    if criterion ?| array['criterionId','version'] then
      if private.review_label(criterion->'criterionId') is null or jsonb_typeof(criterion->'version') is distinct from 'number'
        then return false; end if;
      version_number:=(criterion->>'version')::numeric;
      if version_number not between 1 and 2147483647 or version_number<>trunc(version_number) then return false; end if;
    end if;
  end loop;
  return true;
end $$;

-- Match the same scope under the submission lock and in the private invitation
-- view. A different Action Run cannot supersede this attempt.
create function private.latest_review_attempt(item public.learning_attempts) returns boolean
language sql stable security invoker set search_path=''
return item.withdrawn_at is null and not exists(
  select from public.learning_attempts newer where newer.user_id=item.user_id and newer.course_id=item.course_id
    and newer.assignment_id=item.assignment_id and newer.withdrawn_at is null
    and newer.attempt_number>item.attempt_number and newer.action_run_id is not distinct from item.action_run_id);

revoke all on function private.review_label(jsonb),private.valid_class_review_basis(jsonb),
  private.valid_work_criteria(jsonb),private.latest_review_attempt(public.learning_attempts)
  from public,anon,authenticated,service_role;
-- Bind these names at definition time. Navigation and the invitation view stay
-- security invokers without granting the service access to the private schema.
grant execute on function private.review_label(jsonb),private.valid_class_review_basis(jsonb),
  private.latest_review_attempt(public.learning_attempts) to service_role;

create or replace function public.classwork_navigation(p_actor uuid)
returns table(assigned bigint,todo bigint,pending bigint)
language sql stable security invoker set search_path=''
begin atomic
  with student_tasks as (
    select d.id,row_number() over(partition by r.class_id,r.course_id,r.task_id order by r.ordinal desc) as position
    from public.visible_class_deliveries d join public.class_task_rounds r on r.round_id=d.round_id
    where d.student_id=p_actor
  ), current_status as (
    select (select s.status from public.class_task_submissions s where s.delivery_id=d.id
      and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1) as status
    from student_tasks d where d.position=1
  )
  select count(*),count(*) filter(where status is null or status='needs_revision'),
    (select count(*) from public.class_task_deliveries d
      join public.class_task_releases r on r.id=d.release_id
      join public.teaching_classes c on c.id=r.class_id
      join public.profiles p on p.id=c.teacher_id and p.role in ('teacher','admin')
      where c.teacher_id=p_actor and d.student_id<>p_actor
        and private.valid_class_review_basis(r.requirements)
        and (select s.status from public.class_task_submissions s
        where s.delivery_id=d.id and s.withdrawn_at is null order by s.created_at desc,s.id desc limit 1)='submitted')
  from current_status;
end;

create or replace view public.pending_private_workflow_reviews with (security_invoker=true) as
select r.attempt_id,r.reviewer_id,r.assignment_title,r.criteria,r.standards,
       a.user_id,a.course_id,a.assignment_id,a.attempt_number,a.submitted_at,p.display_name,
       case when a.response->>'kind'='workflow' then
         jsonb_build_object('kind','workflow','runId',a.response->'runId','workflowSnapshot',
           jsonb_build_object('workflowId',a.response#>'{workflowSnapshot,workflowId}',
                              'name',a.response#>'{workflowSnapshot,name}',
                              'revision',a.response#>'{workflowSnapshot,revision}',
                              'definitionHash',a.response#>'{workflowSnapshot,definitionHash}'))
       else a.response end as response,
       a.action_run_id,private.latest_review_attempt(a) as current_receipt
from public.private_workflow_reviews r
join public.learning_attempts a on a.id=r.attempt_id
join public.profiles p on p.id=a.user_id
join lateral (
  select pr.outcome from public.performance_results pr where pr.attempt_id=a.id
  order by pr.version desc limit 1
) latest on latest.outcome='pending'
where r.reviewer_id is not null and a.withdrawn_at is null;

create or replace function public.review_submission_basis(p_attempts uuid[],p_reviewer uuid)
returns table(attempt_id uuid,title text,criteria jsonb,changed boolean,revision text,brief jsonb,available boolean)
language sql stable security definer set search_path='' as $$
  select a.id,private.review_label(t.terms->'title'),
    case when valid then t.terms->'criteria' else '[]'::jsonb end,
    t.terms is distinct from private.current_practice_terms(a.course_id,a.assignment_id),
    t.course_revision,case when jsonb_typeof(t.terms)='object'
      then t.terms-'coverage'-'settingsDigest'-'criteria' end,valid
  from public.learning_attempts a join public.practice_review_courses(p_reviewer) c using(course_id)
  left join private.platform_attempt_terms t on a.id=t.attempt_id
  cross join lateral (select private.valid_work_criteria(t.terms->'criteria') as valid) checked
  where a.id=any(p_attempts) and a.user_id<>p_reviewer and a.withdrawn_at is null
$$;

-- Preserve the existing authorities, lock order and replay checks while using the
-- same validation for each writer as for that source's read projection.
do $$
declare body text; before text; after text; start_at int; end_at int;
begin
  body:=pg_get_functiondef('public.review_class_submission(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure);
  before:=$source$coalesce(issued.requirements->>'title','') !~ '[^[:space:]]'$source$;
  if position(before in body)=0 then raise exception 'Unexpected class review basis'; end if;
  execute replace(body,before,'not private.valid_class_review_basis(issued.requirements)');

  body:=pg_get_functiondef('private.lock_current_attempt(uuid)'::regprocedure);
  before:=$source$exists(select from public.learning_attempts a where a.user_id=item.user_id and a.course_id=item.course_id
    and a.assignment_id=item.assignment_id and a.withdrawn_at is null and a.attempt_number>item.attempt_number
    and a.action_run_id is not distinct from item.action_run_id)$source$;
  if position(before in body)=0 then raise exception 'Unexpected receipt scope'; end if;
  execute replace(body,before,'not private.latest_review_attempt(item)');

  body:=pg_get_functiondef('private.lock_teacher_review(uuid,uuid,text)'::regprocedure);
  before:=$source$coalesce(title,'') !~ '[^[:space:]]'
    or jsonb_typeof(original) is distinct from 'array' or jsonb_array_length(original)=0$source$;
  if position(before in body)=0 or position($source$select t.terms->>'title',$source$ in body)=0
    then raise exception 'Unexpected work review basis'; end if;
  body:=replace(body,$source$select t.terms->>'title',$source$,$source$select private.review_label(t.terms->'title'),$source$);
  execute replace(body,before,'private.review_label(to_jsonb(title)) is null or not private.valid_work_criteria(original)');

  body:=pg_get_functiondef('private.original_review_criteria(uuid,uuid)'::regprocedure);
  before:='coalesce(jsonb_array_length(frozen),0)=0';
  if position(before in body)=0 then raise exception 'Unexpected frozen criteria'; end if;
  execute replace(body,before,'not private.valid_work_criteria(frozen)');

  body:=pg_get_functiondef('private.checked_review_items(jsonb,jsonb)'::regprocedure);
  start_at:=position($source$if (jsonb_typeof(original)='object'$source$ in body);
  end_at:=position($source$and jsonb_typeof(item)='object'$source$ in body);
  if start_at=0 or end_at<=start_at then raise exception 'Unexpected judgment check'; end if;
  after:='if (private.valid_work_criteria(jsonb_build_array(original)) ';
  execute left(body,start_at-1)||after||substr(body,end_at);
end $$;

notify pgrst,'reload schema';
