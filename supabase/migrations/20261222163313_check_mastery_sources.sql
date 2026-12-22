-- A proof added after grading has the same scope as the original result.
create function private.guard_supplemental_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare original jsonb; course text; task text;
begin
  select t.terms,r.course_id,r.assignment_id into original,course,task
  from public.performance_results r join private.platform_attempt_terms t on t.attempt_id=r.attempt_id
  where r.id=new.result_id;
  if found then
    perform 1 from public.courses where id=course for share;
    if original is distinct from private.current_practice_terms(course,task)
      then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_supplemental_terms() from public,anon,authenticated,service_role;
create trigger guard_supplemental_terms before insert or update on public.work_standard_proofs
  for each row execute function private.guard_supplemental_terms();

-- Keep the centralized state policy. For published platform courses require
-- current Micro evidence and a matching snapshot on every counting attempt.
-- Other course scopes retain their existing eligibility policy.
do $patch$
declare
  original text:=pg_get_functiondef('public.recompute_knowledge_mastery(uuid,text,text)'::regprocedure);
  marker text:='and attempt.withdrawn_at is null';
  start_marker text:='select count(*) > 0 and bool_and(coalesce(progress.status=''completed'',false)) into paths_ready';
begin
  if strpos(original,marker)=0 or strpos(original,start_marker)=0 then
    raise exception 'Unexpected mastery policy definition';
  end if;
  original:=replace(original,start_marker,$guard$
  if exists(select from public.courses c where c.id=p_course_id and c.course_type='standard' and not c.class_scoped) then
    if not exists(select from public.courses c where c.id=p_course_id and c.lifecycle='published') then return false; end if;
    if exists(
      select from public.micro_learning_paths p
      left join public.user_micro_path_progress u on u.user_id=p_user_id and u.path_id=p.id
      where p.knowledge_id=p_node_id and p.mode='learn' and p.required and p.status='published'
        and (p.course_id=p_course_id or (p.course_id is null and p.scope='global'))
        and (u.status is distinct from 'completed' or exists(
          select from jsonb_array_elements(public.micro_progress_gaps(p_user_id,array[p.id])) gap
          where (gap->>'required')::boolean is distinct from false))
    ) then return false; end if;
  end if;
  $guard$||start_marker);
  execute replace(original,marker,marker||$guard$
        and (not exists(select from public.courses c where c.id=coverage.course_id and c.course_type='standard' and not c.class_scoped)
          or exists(select from private.platform_attempt_terms terms where terms.attempt_id=attempt.id
            and terms.terms=private.current_practice_terms(coverage.course_id,coverage.assignment_id)))
  $guard$);
end $patch$;
notify pgrst,'reload schema';
