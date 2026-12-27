-- Personal work already freezes the title and rubric on the private review
-- receipt, independent of an invitation. Add only the missing original terms.
-- No historical task, mastery or evidence can be inferred from current content.
alter table public.private_workflow_reviews add column original_task jsonb;

create function private.personal_task_terms(course_ref text,task_ref text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('revision',c.revision,'courseTitle',c.title,'description',a.description,
    'requirements',a.requirements,'expectedOutput',a.expected_output,'placement',a.point_placement,
    'coverage',coalesce((select jsonb_agg(jsonb_build_array(ac.node_id,ac.role,ac.required)
      order by ac.node_id,ac.role,ac.required) from public.assignment_coverages ac
      where ac.course_id=a.course_id and ac.assignment_id=a.id),'[]'::jsonb),
    'knowledgeRevisions',coalesce((select jsonb_object_agg(n.id,n.current_revision_id)
      from public.knowledge_nodes n where exists(select from public.assignment_coverages ac
        where ac.course_id=a.course_id and ac.assignment_id=a.id and ac.node_id=n.id)),'{}'::jsonb),
    'settingsDigest',encode(sha256(convert_to(jsonb_build_array(a.mode,a.completion_criterion,
      a.workflow_template_id,a.practice_settings,a.experience,a.output_contract,a.workflow_input,
      (select jsonb_agg(jsonb_build_array(g.rubric_text,g.criterion_id,g.criterion_version)
        order by g.rubric_text,g.criterion_id,g.criterion_version) from public.personal_learning_goal_criteria g
        where g.course_id=a.course_id and g.assignment_id=a.id))::text,'UTF8')),'hex'))
    from public.course_assignments a join public.courses c on c.id=a.course_id
    where c.id=course_ref and a.id=task_ref and c.course_type='personal' and not c.class_scoped
$$;
revoke all on function private.personal_task_terms from public,anon,authenticated,service_role;

do $$
declare
  body text:=pg_get_functiondef('public.freeze_private_workflow_rubric()'::regprocedure);
  columns constant text:='public.private_workflow_reviews(attempt_id,assignment_title,criteria,standards)';
  source constant text:=' from public.course_assignments a join public.courses c';
begin
  if strpos(body,columns)=0 or strpos(body,source)=0 then raise exception 'Unexpected private submission projection'; end if;
  body:=replace(body,columns,'public.private_workflow_reviews(attempt_id,assignment_title,criteria,standards,original_task)');
  execute replace(body,source,' ,private.personal_task_terms(a.course_id,a.id)'||source);
end $$;

-- A human may still judge the original rubric after a change. Applying that
-- result to current requirements, resuming an Action or evaluating with a
-- model requires the exact task, terms, knowledge versions and owner.
create function private.personal_attempt_current(receipt uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select from public.learning_attempts a
    join public.courses c on c.id=a.course_id and c.course_type='personal' and c.owner_user_id=a.user_id
      and c.lifecycle='published' and not c.class_scoped
    join public.course_assignments t on t.course_id=c.id and t.id=a.assignment_id
    join public.private_workflow_reviews r on r.attempt_id=a.id
    where a.id=receipt and r.original_task=private.personal_task_terms(a.course_id,a.assignment_id)
      and private.review_label(to_jsonb(r.assignment_title))=t.title
      and case when private.valid_work_criteria(r.criteria) then
        t.acceptance_criteria=(select jsonb_agg(v->'rubric' order by n)
          from jsonb_array_elements(r.criteria) with ordinality x(v,n)) else false end
  )
$$;
revoke all on function private.personal_attempt_current from public,anon,authenticated,service_role;

-- Historical personal receipts lack original coverage. A known empty set is
-- also ineligible for knowledge evidence, even when the current task has links.
create or replace function private.review_coverage(attempt uuid)
returns table(course_id text,assignment_id text,node_id text)
language sql stable security definer set search_path='' as $$
  select a.course_id,a.assignment_id,entry->>0
    from public.learning_attempts a join private.platform_attempt_terms t on a.id=t.attempt_id
    cross join lateral jsonb_array_elements(t.terms->'coverage') entry where a.id=attempt
  union all
  select a.course_id,a.assignment_id,entry->>0
    from public.learning_attempts a join public.courses c on c.id=a.course_id
      and c.course_type='personal' and c.owner_user_id=a.user_id and not c.class_scoped
    join public.private_workflow_reviews p on p.attempt_id=a.id
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p.original_task->'coverage')='array'
      then p.original_task->'coverage' else '[]'::jsonb end) entry
    where a.id=attempt and private.review_label(p.original_task->'revision') is not null
      and jsonb_typeof(p.original_task->'knowledgeRevisions')='object' and not exists(
      select from jsonb_array_elements(case when jsonb_typeof(p.original_task->'coverage')='array'
        then p.original_task->'coverage' else '[]'::jsonb end) item
      where case when jsonb_typeof(item)='array' then
        jsonb_array_length(item)<>3 or private.review_label(item->0) is null or
        private.review_label(p.original_task->'knowledgeRevisions'->(item->>0)) is null or
        (item->>1 in ('practice','assess','apply')) is not true or jsonb_typeof(item->2)<>'boolean'
        else true end)
$$;

-- This list is only for an invited reviewer's independent proofs. A matching
-- frozen standard is not evidence of the original task coverage or requiredness.
create function private.invited_proof_standards(receipt uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(s.item order by s.n),'[]'::jsonb)
    from public.private_workflow_reviews r join public.learning_attempts a on a.id=r.attempt_id
    join public.courses c on c.id=a.course_id and c.course_type='personal' and c.owner_user_id=a.user_id
      and c.lifecycle='published' and not c.class_scoped
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.standards)='array'
      then r.standards else '[]'::jsonb end) with ordinality s(item,n)
    join public.mastery_criteria m on m.id=s.item->>'id' and m.status='active'
      and s.item=jsonb_build_object('id',m.id,'version',m.version,'title',m.title)
    join public.knowledge_node_revisions k on k.id=m.knowledge_revision_id and k.node_id=m.knowledge_id
    where r.attempt_id=receipt and r.reviewer_id is not null and a.withdrawn_at is null
      and (r.original_task is null or exists(
        select from private.review_coverage(a.id) cov where cov.node_id=m.knowledge_id))
$$;
revoke all on function private.invited_proof_standards from public,anon,authenticated,service_role;
grant execute on function private.invited_proof_standards to service_role;

-- Keep the invoker view's existing pending and invitation filters and columns.
do $$
declare
  view_sql text:=pg_get_viewdef('public.pending_private_workflow_reviews'::regclass);
  body text:=pg_get_functiondef('private.review_work_and_standards(uuid,uuid,jsonb,jsonb)'::regprocedure);
  check_at constant text:='   if not exists (select 1 from public.mastery_criteria m join private.review_coverage(p_attempt) ac';
begin
  if strpos(view_sql,'r.standards,')=0 or strpos(body,'jsonb_array_elements(private_context.standards)')=0
    or strpos(body,check_at)=0 then raise exception 'Unexpected original review proofs'; end if;
  execute 'create or replace view public.pending_private_workflow_reviews with (security_invoker=true) as '||
    replace(view_sql,'r.standards,','private.invited_proof_standards(r.attempt_id) as standards,');
  body:=replace(body,'jsonb_array_elements(private_context.standards)','jsonb_array_elements(private.invited_proof_standards(p_attempt))');
  execute replace(body,check_at,'   if private_context.attempt_id is null and not exists (select 1 from public.mastery_criteria m join private.review_coverage(p_attempt) ac');
end $$;

-- Current personal requirements are not met by a different edition of the
-- same assignment. The original standard-course terms comparison stays intact.
do $$
declare
  change record;
  current_signature text;
  body text;
begin
  for change in select * from (values
    ('public.recompute_knowledge_mastery(uuid,text,text)',
      '        and attempt.withdrawn_at is null',
      $body$        and attempt.withdrawn_at is null
        and (not exists(select from public.courses c where c.id=coverage.course_id and c.course_type='personal')
          or private.personal_attempt_current(attempt.id))$body$),
    -- User assignment state has no original task revision. For personal work
    -- take practicing only from actual submissions with proven coverage.
    ('public.reconcile_knowledge_state_after_withdrawal(uuid,text,text)',
      '    where state.user_id=p_user_id and state.course_id=p_course_id',
      $body$    where state.user_id=p_user_id and state.course_id=p_course_id
      and not exists(select from public.courses c where c.id=p_course_id and c.course_type='personal')$body$),
    ('public.reconcile_knowledge_state_after_withdrawal(uuid,text,text)',
      'and a.course_id=p_course_id and a.action_run_id is not null',
      $body$and a.course_id=p_course_id and (a.action_run_id is not null
        or exists(select from public.courses c where c.id=p_course_id and c.course_type='personal'))$body$),
    -- Keep the original Result attribution before deletion, including
    -- historical evidence not reconstructible from the current assignment.
    ('public.withdraw_learning_attempt(uuid,uuid,text)','  recovery text;',
      '  recovery text; removed_nodes text[];'),
    ('public.withdraw_learning_attempt(uuid,uuid,text)','  delete from public.knowledge_evidence evidence',
      '  with removed as (delete from public.knowledge_evidence evidence'),
    ('public.withdraw_learning_attempt(uuid,uuid,text)',
      $body$      where result.attempt_id=attempt_record.id
    );$body$,
      $body$      where result.attempt_id=attempt_record.id
    ) returning evidence.node_id)
    select array_agg(distinct r.node_id) into removed_nodes from removed r;$body$),
    ('public.withdraw_learning_attempt(uuid,uuid,text)',
      '    select original.node_id from private.review_coverage(attempt_record.id) original',
      $body$    select original.node_id from private.review_coverage(attempt_record.id) original
    union
    select unnest(removed_nodes)$body$),
    ('public.withdraw_learning_attempt(uuid,uuid,text)',
      $body$      and coverage.assignment_id=attempt_record.assignment_id$body$,
      $body$      and coverage.assignment_id=attempt_record.assignment_id
      and not exists(select from public.courses c where c.id=attempt_record.course_id and c.course_type='personal')$body$),
    ('public.withdraw_learning_attempt(uuid,uuid,text)',
      $body$when c.course_type='personal' then c.owner_user_id=p_user_id$body$,
      $body$when c.course_type='personal' then c.owner_user_id=p_user_id and private.personal_attempt_current(attempt_record.id)$body$),
    -- The same original terms check runs before an AI claim and inside the
    -- result transaction. Explicit teacher decisions rely on their own rubric.
    ('public.claim_assignment_ai_evaluation(uuid,uuid)',
      '  select count(*) into user_requests from assignment_ai_evaluations rate_row',
      $body$  perform from public.courses c where c.id=attempt_record.course_id and c.course_type='personal' for share;
  if found and not private.personal_attempt_current(p_attempt_id) then
    return query select 'terms_changed'::text,null::uuid,p_attempt_id,null::uuid,null::text,null::text; return;
  end if;
  select count(*) into user_requests from assignment_ai_evaluations rate_row$body$),
    ('private.guard_practice_terms()',
      $body$  perform from public.courses where id=new.course_id and course_type='standard' and not class_scoped for share;$body$,
      $body$  if new.evaluator_kind='ai' then
    perform from public.courses where id=new.course_id and course_type='personal' for share;
    if found and not private.personal_attempt_current(new.attempt_id) then
      raise exception 'practice_terms_changed' using errcode='PT409';
    end if;
  end if;
  perform from public.courses where id=new.course_id and course_type='standard' and not class_scoped for share;$body$),
    ('public.record_assignment_ai_evaluation(uuid,uuid,text,numeric,jsonb,text,text)',
      '    from assignment_coverages ac',
      '    from private.review_coverage(attempt_record.id) ac')
  ) as changes(signature,previous,replacement) order by signature loop
    if current_signature is distinct from change.signature then
      if body is not null then execute body; end if;
      current_signature:=change.signature;
      body:=pg_get_functiondef(change.signature::regprocedure);
    end if;
    if strpos(body,change.previous)=0 or strpos(substr(body,strpos(body,change.previous)+1),change.previous)>0
      then raise exception 'Unexpected original practice function %',change.signature; end if;
    body:=replace(body,change.previous,change.replacement);
  end loop;
  execute body;
end $$;

-- Reuse the history reader. The owner can still identify a pre-snapshot
-- private receipt by its own frozen title without borrowing a later edition.
do $$
declare
  body text:=pg_get_functiondef('public.owner_attempt_locations(uuid,uuid[])'::regprocedure);
  anchor constant text:='where a.user_id=p_actor and a.id=any(p_attempts)';
begin
  if strpos(body,anchor)=0 then raise exception 'Unexpected receipt attribution'; end if;
  execute replace(body,anchor,anchor||$new$
  union all
  select a.id,p.assignment_title,p.original_task->>'courseTitle',p.original_task->>'revision',
    case when c.lifecycle='published' then p.original_task->'placement' end,
    case when c.lifecycle='published' then p.original_task->'coverage' end,null::jsonb,null::jsonb,null::jsonb
  from public.learning_attempts a join public.private_workflow_reviews p on p.attempt_id=a.id
    join public.courses c on c.id=a.course_id and c.course_type='personal' and c.owner_user_id=p_actor
      and not c.class_scoped
  where a.user_id=p_actor and a.id=any(p_attempts)$new$);
end $$;

-- Only the server may request these receipt-bound prompts. Never return a
-- workflow, hidden cases, grading answers, settings or raw edition documents.
create function public.owner_practice_context(p_actor uuid,p_attempts uuid[])
returns table(attempt_id uuid,course_id text,assignment_id text,action_run_id uuid,
  revision text,brief jsonb,coverage jsonb,experience_type text)
language sql stable security definer set search_path='' as $$
with owned as (
  select a.id,a.course_id,a.assignment_id,a.action_run_id,
    case when c.course_type='personal' then p.original_task->>'revision' else t.course_revision end as course_revision,
    case when c.course_type='personal' then coalesce(p.original_task,'{}'::jsonb)||
      jsonb_build_object('title',p.assignment_title,'criteria',p.criteria) else t.terms end as terms
  from public.learning_attempts a
  join public.courses c on c.id=a.course_id and c.lifecycle='published' and not c.class_scoped
    and (c.course_type='standard' or (c.course_type='personal' and c.owner_user_id=p_actor))
  left join private.platform_attempt_terms t on t.attempt_id=a.id and c.course_type='standard'
  left join public.private_workflow_reviews p on p.attempt_id=a.id and c.course_type='personal'
  where a.user_id=p_actor and a.withdrawn_at is null and a.id=any(p_attempts)
    and cardinality(p_attempts) between 1 and 100
)
select o.id,o.course_id,o.assignment_id,o.action_run_id,o.course_revision,
  case when private.review_label(o.terms->'title') is not null then
    jsonb_build_object('title',o.terms->'title')||
    case when private.valid_work_criteria(o.terms->'criteria')
      then jsonb_build_object('criteria',(select jsonb_agg(v->'rubric' order by n)
        from jsonb_array_elements(o.terms->'criteria') with ordinality x(v,n)))
      else '{}'::jsonb end||
    case when jsonb_typeof(o.terms->'description')='string'
        and jsonb_typeof(o.terms->'expectedOutput')='string'
        and jsonb_typeof(o.terms->'requirements')='array'
        and not jsonb_path_exists(o.terms->'requirements','$[*] ? (@.type() != "string")')
      then jsonb_build_object('description',o.terms->'description',
        'requirements',o.terms->'requirements','expectedOutput',o.terms->'expectedOutput')
      else '{}'::jsonb end
    end,
  case when jsonb_typeof(o.terms->'coverage')='array' then o.terms->'coverage' end,
  -- A digest is not a validator or an answer key. Only disclose the type
  -- when the exact original edition still contains the matching settings.
  case when e.evaluation_basis->o.assignment_id=o.terms and e.content#>>'{courses,id}'=o.course_id
    and e.content#>>'{courses,revision}'=o.course_revision then (
      select case when count(*)=1 and bool_and(
        o.terms->>'settingsDigest'=encode(sha256(convert_to(jsonb_build_array(
          item->'practice_settings',item->'experience',item->'output_contract',item->'workflow_input')::text,'UTF8')),'hex')
        and item#>>'{experience,type}' in ('answer','code','workflow','trace'))
        then min(item#>>'{experience,type}') end
      from jsonb_array_elements(case when jsonb_typeof(e.content->'course_assignments')='array'
          then e.content->'course_assignments' else '[]' end) item
      where item->>'course_id'=o.course_id and item->>'id'=o.assignment_id) end
from owned o left join private.platform_editions e
  on e.course_id=o.course_id and e.revision=o.course_revision
$$;
revoke all on function public.owner_practice_context(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.owner_practice_context(uuid,uuid[]) to service_role;
notify pgrst,'reload schema';
