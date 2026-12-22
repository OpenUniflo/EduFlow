-- Capture practice requirements when the learner actually submits. No historic
-- attempt can be attributed to today's coverage by taking a retroactive snapshot.
create table private.platform_attempt_terms (
  attempt_id uuid primary key references public.learning_attempts(id) on delete cascade,
  terms jsonb not null
);
alter table private.platform_attempt_terms enable row level security;
revoke all on private.platform_attempt_terms from public,anon,authenticated,service_role;

create function private.current_practice_terms(p_course text,p_task text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'title',a.title,'description',a.description,'requirements',a.requirements,
    'expectedOutput',a.expected_output,'mode',a.mode,'completion',a.completion_criterion,
    'placement',a.point_placement,'template',a.workflow_template_id,
    'settingsDigest',encode(sha256(convert_to(jsonb_build_array(a.practice_settings,a.experience,a.output_contract,a.workflow_input)::text,'UTF8')),'hex'),
    'criteria',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'rubric',x.label,'criterionId',g.criterion_id,'version',g.criterion_version)) order by x.position)
      from jsonb_array_elements_text(a.acceptance_criteria) with ordinality x(label,position)
      left join public.personal_learning_goal_criteria g on g.course_id=a.course_id
        and g.assignment_id=a.id and g.rubric_text=x.label),'[]'::jsonb),
    'coverage',coalesce((select jsonb_agg(jsonb_build_array(ac.node_id,ac.role,ac.required)
      order by ac.node_id,ac.role,ac.required) from public.assignment_coverages ac
      where ac.course_id=a.course_id and ac.assignment_id=a.id),'[]'::jsonb))
  from public.course_assignments a join public.courses c on c.id=a.course_id
  where a.course_id=p_course and a.id=p_task and c.course_type='standard' and not c.class_scoped
$$;
revoke all on function private.current_practice_terms(text,text) from public,anon,authenticated,service_role;

create function private.capture_practice_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
  perform 1 from public.courses where id=new.course_id for share;
  snapshot:=private.current_practice_terms(new.course_id,new.assignment_id);
  if snapshot is not null then
    insert into private.platform_attempt_terms values(new.id,snapshot);
  end if;
  return new;
end $$;
revoke all on function private.capture_practice_terms() from public,anon,authenticated,service_role;
create trigger capture_practice_terms after insert on public.learning_attempts
  for each row execute function private.capture_practice_terms();

-- Finalization currently projects from live coverage. Block a changed assignment
-- before any result, state, or evidence can be attributed to the wrong point.
create function private.guard_practice_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
  select terms into snapshot from private.platform_attempt_terms where attempt_id=new.attempt_id;
  if not found then return new; end if;
  perform 1 from public.courses where id=new.course_id for share;
  if snapshot is distinct from private.current_practice_terms(new.course_id,new.assignment_id)
    then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  return new;
end $$;
revoke all on function private.guard_practice_terms() from public,anon,authenticated,service_role;
create trigger guard_practice_terms before insert on public.performance_results
  for each row execute function private.guard_practice_terms();

create function public.practice_review_terms(p_attempts uuid[])
returns table(attempt_id uuid,title text,criteria jsonb,changed boolean)
language sql stable security definer set search_path='' as $$
  select t.attempt_id,t.terms->>'title',t.terms->'criteria',
    t.terms is distinct from private.current_practice_terms(a.course_id,a.assignment_id)
  from private.platform_attempt_terms t join public.learning_attempts a on a.id=t.attempt_id
  where t.attempt_id=any(p_attempts) and a.withdrawn_at is null
  order by t.attempt_id
$$;
revoke all on function public.practice_review_terms(uuid[]) from public,anon,authenticated;
grant execute on function public.practice_review_terms(uuid[]) to service_role;
notify pgrst,'reload schema';
