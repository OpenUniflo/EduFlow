-- class_edition is NOT NULL, including for ordinary platform Micro.
do $$
declare f regprocedure; body text;
begin
  foreach f in array array['private.platform_content(text)'::regprocedure,
    'private.pin_platform_start()'::regprocedure,
    'public.publish_platform_tasks(text,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure]
  loop
    body:=pg_get_functiondef(f);
    if position('class_edition is null' in body)=0 then raise exception 'Unexpected edition function %',f; end if;
    execute replace(body,'class_edition is null','class_edition is false');
  end loop;
end $$;

-- Existing service-only transactions must resolve the exact same rows as
-- the reader. An empty array in an edition never falls through to live data.
create function public.practice_tasks(actor uuid,course text)
returns setof public.course_assignments language sql stable security definer set search_path='' as $$
  with e as (select content from public.platform_course_editions(actor,array[course]))
  select r.* from e,jsonb_populate_recordset(null::public.course_assignments,e.content->'course_assignments') r
  union all select a.* from public.course_assignments a where a.course_id=course and not exists(select from e)
$$;
create function public.practice_coverages(actor uuid,course text)
returns setof public.assignment_coverages language sql stable security definer set search_path='' as $$
  with e as (select content from public.platform_course_editions(actor,array[course]))
  select r.* from e,jsonb_populate_recordset(null::public.assignment_coverages,e.content->'assignment_coverages') r
  union all select a.* from public.assignment_coverages a where a.course_id=course and not exists(select from e)
$$;
revoke all on function public.practice_tasks(uuid,text),public.practice_coverages(uuid,text)
  from public,anon,authenticated;
grant execute on function public.practice_tasks(uuid,text),public.practice_coverages(uuid,text) to service_role;

do $$
declare f regprocedure; body text; actor text;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and proname in ('record_conversation_assignment_attempt','start_assignment_learning_state')
  loop
    body:=pg_get_functiondef(f);
    actor:=case when position('p_learner_user_id' in body)>0 then 'p_learner_user_id' else 'p_user_id' end;
    if position('join course_assignments a' in body)=0 or position('from assignment_coverages' in body)=0
      then raise exception 'Unexpected practice transaction %',f; end if;
    body:=replace(body,'join course_assignments a','join public.practice_tasks('||actor||',p_course_id) a');
    execute replace(body,'from assignment_coverages','from public.practice_coverages('||actor||',p_course_id)');
  end loop;
  body:=pg_get_functiondef('public.withdraw_learning_attempt(uuid,uuid,text)'::regprocedure);
  if position('from public.assignment_coverages coverage' in body)=0 then raise exception 'Unexpected withdrawal transaction'; end if;
  execute replace(body,'from public.assignment_coverages coverage',
    'from public.practice_coverages(p_user_id,attempt_record.course_id) coverage');
end $$;
