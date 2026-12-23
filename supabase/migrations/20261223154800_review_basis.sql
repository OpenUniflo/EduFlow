-- Use the same lock order as recorded reviews (task, then receipt). Identify
-- the immutable scope first and re-read withdrawal state under both locks.
do $$
declare body text; marker text;
begin
  body:=pg_get_functiondef('public.withdraw_learning_attempt(uuid,uuid,text)'::regprocedure);
  marker:='  if attempt_record.withdrawn_at is not null then';
  if position(marker in body)=0 or position('attempt_record.course_id||' in body)=0 then
    raise exception 'Unexpected withdrawal transaction'; end if;
  body:=replace(body,'where id=p_attempt_id and user_id=p_user_id for update;',
    'where id=p_attempt_id and user_id=p_user_id;');
  execute replace(body,marker,$guard$
  select * into strict attempt_record from public.learning_attempts
    where id=p_attempt_id and user_id=p_user_id for update;
$guard$||marker);
end $$;

-- Save the evaluator binding at publication, separately from public content.
-- Do not backfill missing historical rubrics with a current definition.
alter table private.platform_editions add column evaluation_basis jsonb;
alter table private.platform_attempt_terms add column course_revision text;

create function private.bind_edition_rubrics() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  select coalesce(jsonb_object_agg(a.id,private.current_practice_terms(new.course_id,a.id)),'{}')
    into new.evaluation_basis from public.course_assignments a where a.course_id=new.course_id;
  return new;
end $$;
create trigger bind_edition_rubrics before insert on private.platform_editions
  for each row execute function private.bind_edition_rubrics();

create function private.student_practice_terms(student uuid,course text,task text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare basis jsonb;
begin
  select e.evaluation_basis->task into basis from private.platform_editions e
    join public.platform_course_editions(student,array[course]) p using(course_id,revision);
  if found then return basis; end if;
  return private.current_practice_terms(course,task);
end $$;
create or replace function private.capture_practice_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb; revision_id text;
begin
  select revision into revision_id from public.courses where id=new.course_id for share;
  select coalesce((select revision from public.platform_course_editions(new.user_id,array[new.course_id])),revision_id)
    into revision_id;
  snapshot:=private.student_practice_terms(new.user_id,new.course_id,new.assignment_id);
  if snapshot is not null then
    insert into private.platform_attempt_terms(attempt_id,terms,course_revision) values(new.id,snapshot,revision_id);
  elsif exists(select from public.courses where id=new.course_id and course_type='standard' and not class_scoped) then
    raise exception 'practice_terms_missing' using errcode='PT409';
  end if;
  return new;
end $$;

-- A teacher's ability to read published content is not a grant to see
-- another teacher's learners. Keep platform staff and legacy shared catalogs.
create function public.practice_review_courses(p_reviewer uuid)
returns table(course_id text) language sql stable security definer set search_path='' as $$
  select c.id from public.courses c join public.profiles p on p.id=p_reviewer
  where c.course_type='standard' and not c.class_scoped and c.lifecycle='published'
    and (p.role='admin' or (p.role='teacher' and (c.author_user_id is null or c.author_user_id=p.id)))
$$;
revoke all on function public.practice_review_courses(uuid) from public,anon,authenticated;
grant execute on function public.practice_review_courses(uuid) to service_role;

create function private.original_review_criteria(reviewer uuid,attempt uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare frozen jsonb;
begin
  select t.terms->'criteria' into frozen from private.platform_attempt_terms t
    join public.learning_attempts a on t.attempt_id=a.id
    join public.practice_review_courses(reviewer) c on c.course_id=a.course_id
    where a.id=attempt and a.user_id<>reviewer and a.withdrawn_at is null;
  if not found then
    if exists(select from public.learning_attempts a join public.practice_review_courses(reviewer) c using(course_id)
      where a.id=attempt and a.withdrawn_at is null and a.user_id<>reviewer)
      then raise exception 'practice_terms_missing' using errcode='PT409'; end if;
    raise insufficient_privilege;
  end if;
  if coalesce(jsonb_array_length(frozen),0)=0 then raise exception 'practice_terms_missing' using errcode='PT409'; end if;
  return frozen;
end $$;

create function private.review_coverage(attempt uuid)
returns table(course_id text,assignment_id text,node_id text)
language sql stable security definer set search_path='' as $$
  select a.course_id,a.assignment_id,entry->>0
    from public.learning_attempts a join private.platform_attempt_terms t on a.id=t.attempt_id
    cross join lateral jsonb_array_elements(t.terms->'coverage') entry where a.id=attempt
  union all
  select a.course_id,a.assignment_id,c.node_id from public.learning_attempts a
    join public.courses p on p.id=a.course_id and p.course_type<>'standard'
    join public.assignment_coverages c on c.course_id=a.course_id and c.assignment_id=a.assignment_id
    where a.id=attempt
$$;
revoke all on function private.bind_edition_rubrics(),private.student_practice_terms(uuid,text,text),
  private.original_review_criteria(uuid,uuid),private.review_coverage(uuid) from public,anon,authenticated,service_role;

-- Human decisions refer to the original terms. Never apply a late model
-- judgment to withdrawn work or a different version.
create or replace function private.guard_practice_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
  if new.version<=1 then return new; end if;
  perform from public.learning_attempts where id=new.attempt_id and withdrawn_at is null for update;
  if not found then raise exception 'formal_attempt_not_found' using errcode='P0002'; end if;
  perform from public.courses where id=new.course_id and course_type='standard' and not class_scoped for share;
  if not found then return new; end if;
  if new.evaluator_kind='manual' then
    perform private.original_review_criteria(new.evaluated_by,new.attempt_id);
  else
    select terms into snapshot from private.platform_attempt_terms where attempt_id=new.attempt_id;
    if snapshot is null or snapshot is distinct from private.current_practice_terms(new.course_id,new.assignment_id)
      then raise exception 'practice_terms_changed' using errcode='PT409'; end if;
  end if;
  return new;
end $$;

-- Retain existing personal/invited review, evidence and action transactions.
-- Only substitute their source of terms, coverage and authority.
do $$
declare body text; start_at int; end_at int; f regprocedure;
begin
  body:=pg_get_functiondef('public.record_personal_learning_review(uuid,uuid,jsonb)'::regprocedure);
  start_at:=position('  if frozen_criteria is null then' in body);
  end_at:=position('  configured:=' in body);
  if start_at=0 or end_at<=start_at then raise exception 'Unexpected review criteria'; end if;
  body:=left(body,start_at-1)||$guard$
  if frozen_criteria is null then
    frozen_criteria:=private.original_review_criteria(p_reviewer_id,p_attempt_id);
  end if;
$guard$||substr(body,end_at);
  body:=replace(body,'join public.assignment_coverages ac','join private.review_coverage(p_attempt_id) ac');
  execute body;
  alter function public.record_personal_learning_review(uuid,uuid,jsonb) security definer;

  foreach f in array array['public.review_work_and_standards(uuid,uuid,jsonb,jsonb)'::regprocedure,
    'public.supplement_work_proofs(uuid,uuid,uuid,jsonb)'::regprocedure]
  loop
    body:=pg_get_functiondef(f);
    if position('join public.assignment_coverages ac' in body)=0 then raise exception 'Unexpected proof transaction'; end if;
    body:=replace(body,'join public.assignment_coverages ac','join private.review_coverage(p_attempt) ac');
    body:=replace(body,' select * into strict latest from public.performance_results',
      ' perform private.original_review_criteria(p_reviewer,p_attempt); select * into strict latest from public.performance_results');
    execute body;
    execute format('alter function %s security definer',f);
  end loop;

  body:=pg_get_functiondef('public.record_manual_assignment_review(uuid,text,text,uuid,uuid)'::regprocedure);
  if position('from assignment_coverages ac' in body)=0 then raise exception 'Unexpected evidence transaction'; end if;
  execute replace(body,'from assignment_coverages ac','from private.review_coverage(target_attempt) ac');
  alter function public.record_manual_assignment_review(uuid,text,text,uuid,uuid) security definer;
  alter function public.record_manual_assignment_review(uuid,text,text,uuid,uuid) set search_path=pg_catalog,public,pg_temp;

  body:=pg_get_functiondef('public.recompute_knowledge_mastery(uuid,text,text)'::regprocedure);
  body:=replace(body,'private.current_practice_terms(coverage.course_id,coverage.assignment_id)',
    'private.student_practice_terms(p_user_id,coverage.course_id,coverage.assignment_id)');
  execute replace(body,'from assignment_coverages coverage','from public.practice_coverages(p_user_id,p_course_id) coverage');
  body:=pg_get_functiondef('public.finalize_assignment_mastery(uuid,text,text)'::regprocedure);
  execute replace(body,'from assignment_coverages','from public.practice_coverages(p_user_id,p_course_id)');
end $$;

create function public.review_submission_basis(p_attempts uuid[],p_reviewer uuid)
returns table(attempt_id uuid,title text,criteria jsonb,changed boolean,revision text,brief jsonb,available boolean)
language sql stable security definer set search_path='' as $$
  select a.id,t.terms->>'title',coalesce(t.terms->'criteria','[]'::jsonb),
    t.terms is distinct from private.current_practice_terms(a.course_id,a.assignment_id),
    t.course_revision, t.terms-'coverage'-'settingsDigest'-'criteria',
    coalesce(jsonb_array_length(t.terms->'criteria'),0)>0
  from public.learning_attempts a join public.practice_review_courses(p_reviewer) c using(course_id)
  left join private.platform_attempt_terms t on a.id=t.attempt_id
  where a.id=any(p_attempts) and a.user_id<>p_reviewer and a.withdrawn_at is null
$$;
revoke all on function public.review_submission_basis(uuid[],uuid) from public,anon,authenticated;
grant execute on function public.review_submission_basis(uuid[],uuid) to service_role;
revoke execute on function public.practice_review_terms(uuid[]),
 public.record_manual_assignment_review(uuid,text,text,uuid),public.record_manual_assignment_review(uuid,text,text,uuid,uuid),
 public.record_personal_learning_review(uuid,uuid,jsonb) from service_role;
notify pgrst,'reload schema';
