-- Rubrics and private targets live in immutable release requirements. Each
-- report is submitted atomically with its run, including pending evaluations.
alter table public.class_task_releases add constraint class_task_rubric_version
 check (not (requirements ? 'rubric') or
  (requirements #>> '{rubric,version}' = '1' and
   jsonb_typeof(requirements #> '{rubric,criteria}') = 'array') is true) not valid;

create function public.classwork_review_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  edition public.class_task_releases;
  item jsonb;
  review jsonb;
begin
  if tg_op = 'UPDATE' then
    if new.runs is distinct from old.runs or new.delivery_id is distinct from old.delivery_id then
      raise exception 'Frozen classwork cannot be replaced';
    end if;
    return new;
  end if;
  select r.* into strict edition from public.class_task_deliveries d
    join public.class_task_releases r on r.id=d.release_id where d.id=new.delivery_id;
  if not (edition.requirements ? 'rubric') then return new; end if;
  if jsonb_array_length(new.runs) <> jsonb_array_length(edition.requirements->'cases') then
    raise exception 'Missing cases';
  end if;
  for item in select value from jsonb_array_elements(new.runs) loop
    review:=item->'selfReview';
    if (review->>'version' = '1' and review->>'releaseId'=edition.id::text
      and review->>'caseId'=item->>'caseId' and review->>'runId'=item->>'runId'
      and review->>'status' in ('complete','pending')
      and jsonb_typeof(review->'marks')='array') is not true then
      raise exception 'Invalid classwork report';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.classwork_review_guard() from public,anon,authenticated;
create trigger classwork_frozen_review before insert or update of runs,delivery_id
 on public.class_task_submissions for each row execute function public.classwork_review_guard();
