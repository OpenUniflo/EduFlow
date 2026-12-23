-- Resolve output contracts in the same edition used by the learner, not
-- the currently edited assignment. Legacy unpublished snapshots grant nothing.
create or replace view private.available_output_tasks as
select d.id,d.student_id,d.release_id,r.course_id,r.task_id,
  r.requirements->>'title' as title,r.requirements->'outputContract' as contract,
  false as platform,jsonb_build_array('class',r.class_id,r.course_id,r.draft_revision,rounds.ordinal) as scope
from public.visible_class_deliveries d
join public.class_task_releases r on r.id=d.release_id
join public.class_task_rounds rounds on rounds.round_id=r.round_id
join public.class_course_access a on (a.student_id,a.class_id,a.course_id,a.revision)
  =(d.student_id,r.class_id,r.course_id,r.draft_revision)
union all
select s.id,s.student_id,s.release_id,s.course_id,s.task_id,a.title,a.output_contract,true,
  jsonb_build_array('platform',s.course_id,s.edition)
from private.platform_output_scopes s
join public.courses c on c.id=s.course_id
left join lateral public.platform_course_editions(s.student_id,array[s.course_id]) e on true
join lateral public.practice_tasks(s.student_id,s.course_id) a on a.id=s.task_id
where c.lifecycle='published' and c.course_type='standard' and not c.class_scoped
  and coalesce(e.revision,c.revision)=s.edition
  and s.terms=private.student_practice_terms(s.student_id,s.course_id,s.task_id);

CREATE OR REPLACE FUNCTION public.open_platform_outputs(p_actor uuid, p_course text, p_task text)
 RETURNS TABLE(id uuid, release_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_edition text; v_terms jsonb;
begin
  select coalesce(e.revision,c.revision) into v_edition from public.courses c
    left join lateral public.platform_course_editions(p_actor,array[c.id]) e on true
    join lateral public.practice_tasks(p_actor,c.id) a on a.course_id=c.id
    join public.user_assignment_states u on u.course_id=c.id and u.assignment_id=a.id and u.user_id=p_actor
    where c.id=p_course and a.id=p_task and c.lifecycle='published' and not c.class_scoped
      and c.course_type='standard' and a.output_contract is not null and u.started_at is not null
    for share of c,u;
  if not found then raise insufficient_privilege; end if;
  v_terms:=private.student_practice_terms(p_actor,p_course,p_task);
  insert into private.platform_output_scopes(student_id,course_id,task_id,edition,terms)
    values(p_actor,p_course,p_task,v_edition,v_terms) on conflict do nothing;
  return query select s.id,s.release_id from private.platform_output_scopes s
    where s.student_id=p_actor and s.course_id=p_course and s.task_id=p_task
      and s.edition=v_edition and s.terms=v_terms;
end
$function$;

CREATE OR REPLACE FUNCTION private.pin_platform_inputs()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare refs jsonb; chosen jsonb; item record; target private.available_output_tasks;
begin
  select a.output_contract->'references' into refs from public.practice_tasks(new.user_id,new.course_id) a
    join public.courses c on c.id=a.course_id and c.course_type='standard' and not c.class_scoped
    where a.course_id=new.course_id and a.id=new.assignment_id;
  chosen:=coalesce(new.response->'practiceInputs','{}');
  if jsonb_typeof(chosen)<>'object' or exists(select from jsonb_array_elements(refs) link
      where link->>'required'='true' and not (chosen ? (link->>'input')))
    then raise exception 'Missing required practice output' using errcode='PT409'; end if;
  if chosen='{}' then return new; end if;
  select * into target from private.available_output_tasks t where t.platform and t.student_id=new.user_id
    and t.course_id=new.course_id and t.task_id=new.assignment_id;
  if not found then raise exception 'Missing output scope' using errcode='PT409'; end if;
  for item in select * from jsonb_each_text(chosen) order by value loop
    perform 1 from private.practice_outputs o where o.id=item.value::uuid and o.revoked_at is null for share;
    if not found or not exists(
      select from public.practice_outputs_for(new.user_id,target.id,target.release_id,item.value::uuid) o,
        jsonb_array_elements(refs) link
      where link->>'input'=item.key and link->>'taskId'=o.task_id and link->>'outputId'=o.output_id
        and o.delivery_id<>target.id and
        case new.response->>'kind'
          when 'answer' then o.body->>'type'='text' and strpos(new.response->>'text',o.body->>'value')>0
          when 'workflow' then o.body->>'type'<>'workflow' or
            new.response#>>'{workflowSnapshot,workflowId}'='linked-'||target.id::text||'-'||o.id::text
          else false end)
      then raise exception 'Invalid output selection' using errcode='PT409'; end if;
    insert into private.platform_submission_inputs values(new.id,item.key,item.value::uuid);
  end loop;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION public.platform_input_availability(p_actor uuid, p_course text, p_task text)
 RETURNS TABLE(input text, required boolean, available boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select ref->>'input',coalesce((ref->>'required')::boolean,false),
    exists(
      select from private.available_output_tasks source
      join private.practice_outputs o on o.delivery_id=source.id and o.release_id=source.release_id
      where source.platform and source.student_id=p_actor and source.course_id=c.id
        and source.task_id=ref->>'taskId' and o.output_id=ref->>'outputId' and o.revoked_at is null
    )
  from public.courses c join lateral public.practice_tasks(p_actor,c.id) a on a.course_id=c.id
  cross join lateral jsonb_array_elements(a.output_contract->'references') ref
  where c.id=p_course and a.id=p_task and c.lifecycle='published'
    and c.course_type='standard' and not c.class_scoped
$function$;
