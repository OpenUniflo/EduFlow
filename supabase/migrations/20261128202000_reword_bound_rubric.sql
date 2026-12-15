-- The stable identity of a reviewed item is (course, assignment, criterion, version).
create function public.reword_bound_rubric(p_actor uuid,p_course text,p_assignment text,p_id text,p_version integer,p_previous text,p_next text)
returns void language plpgsql security invoker set search_path='' as $$
declare rubric jsonb; existing text; changed jsonb;
begin
 if not exists(select from public.profiles where id=p_actor and role in ('teacher','admin')) then raise insufficient_privilege; end if;
 if length(trim(p_next)) not between 1 and 1200 or p_next is null then raise exception 'invalid_rubric'; end if;
 select a.acceptance_criteria into strict rubric from public.course_assignments a join public.courses c on c.id=a.course_id
 where a.course_id=p_course and a.id=p_assignment and c.course_type='standard' for update of a;
 select rubric_text into strict existing from public.personal_learning_goal_criteria
 where (course_id,assignment_id,criterion_id,criterion_version)=(p_course,p_assignment,p_id,p_version) for update;
 if existing=trim(p_next) and rubric ? existing then return; end if;
 if existing is distinct from p_previous or (select count(*) from jsonb_array_elements_text(rubric) t where t=existing)<>1 or rubric ? trim(p_next)
 then raise exception 'stale_or_ambiguous_rubric' using errcode='40001'; end if;
 select jsonb_agg(case when value=existing then trim(p_next) else value end order by ord) into changed
 from jsonb_array_elements_text(rubric) with ordinality as parts(value,ord);
 update public.personal_learning_goal_criteria set rubric_text=trim(p_next)
 where (course_id,assignment_id,criterion_id,criterion_version)=(p_course,p_assignment,p_id,p_version);
 update public.course_assignments set acceptance_criteria=changed where course_id=p_course and id=p_assignment;
end $$;
revoke all on function public.reword_bound_rubric(uuid,text,text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.reword_bound_rubric(uuid,text,text,text,integer,text,text) to service_role;
