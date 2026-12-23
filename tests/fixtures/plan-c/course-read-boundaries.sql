-- This file can also be included in the rollback-only regression probe.
do $fixture$
declare
  owner_id uuid := gen_random_uuid();
  colleague uuid := gen_random_uuid();
  manager uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  prefix text := gen_random_uuid()::text;
  fact record;
  actual text[];
begin
  insert into auth.users(id) values(owner_id),(colleague),(manager),(learner);
  insert into public.profiles(id,role) values
    (owner_id,'teacher'),(colleague,'teacher'),(manager,'admin'),(learner,'student');
  insert into public.courses(id,title,description,revision,lifecycle,author_user_id,class_scoped)
    values(prefix||'published','Sample','','1','published',owner_id,false),
          (prefix||'draft','Sample','','1','draft',owner_id,false),
          (prefix||'archive','Sample','','1','archived',owner_id,false),
          (prefix||'class','Sample','','1','draft',owner_id,true),
          (prefix||'unassigned','Sample','','1','draft',null,false);
  insert into public.courses(id,title,description,revision,lifecycle,course_type,owner_user_id)
    values(prefix||'personal','Sample','','1','draft','personal',learner);
  insert into public.course_curricula(course_id,id,generation_mode)
    select id,'root','manual' from public.courses where starts_with(id,prefix);
  set local role authenticated;
  for fact in select * from (values
    (owner_id, array['archive','class','draft','published','unassigned']),
    (colleague, array['published','unassigned']),
    (manager, array['published','unassigned']),
    (learner, array['personal','published'])
  ) as expected(actor,visible) loop
    perform set_config('request.jwt.claim.sub',fact.actor::text,true);
    select array_agg(substr(id,length(prefix)+1) order by id)
      into actual from public.courses where starts_with(id,prefix);
    if actual is distinct from fact.visible then raise exception 'Unexpected course visibility: %',actual; end if;
    select array_agg(substr(course_id,length(prefix)+1) order by course_id)
      into actual from public.course_curricula where starts_with(course_id,prefix);
    if actual is distinct from fact.visible then raise exception 'Unexpected curriculum visibility: %',actual; end if;
  end loop;
  reset role;
end $fixture$;
