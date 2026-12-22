-- A stale app instance must not publish the full draft after a teacher has
-- restricted the edition, even if a request arrives during flag rollback.
create function private.check_class_chapter_scope() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  selected jsonb;
  actual jsonb;
begin
  select d.payload#>'{state,openChapterIds}' into selected
    from public.course_authoring_drafts d where d.course_id=new.course_id and d.revision=new.revision for share;
  if selected is null then return new; end if;
  select jsonb_agg(distinct ch->>'id') into actual
    from jsonb_array_elements(new.course_map->'chapters') ch;
  if jsonb_typeof(selected)<>'array' or actual is null or not (selected @> actual and actual @> selected)
     or jsonb_array_length(selected)<>jsonb_array_length(actual)
     or jsonb_array_length(actual)<>jsonb_array_length(new.course_map->'chapters')
     then raise invalid_parameter_value; end if;
  return new;
end $$;
revoke all on function private.check_class_chapter_scope() from public,anon,authenticated,service_role;
create trigger check_class_chapter_scope before insert on public.class_course_editions
  for each row execute function private.check_class_chapter_scope();

create function private.guard_class_draft_version() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.payload->>'classPointVersion' is distinct from '1' and
     (old.payload->>'classPointVersion'='1' or new.payload#>'{state,openChapterIds}' is not null)
    then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function private.guard_class_draft_version() from public,anon,authenticated,service_role;
create trigger guard_class_draft_version before update on public.course_authoring_drafts
  for each row execute function private.guard_class_draft_version();
