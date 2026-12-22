-- A handover is a metadata-only revision. The audited maintenance operation
-- runs as its invoker; service callers cannot read or insert audit rows.
create function private.guard_class_draft() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and old.author_user_id is distinct from new.author_user_id then
    if new.revision=old.revision+1 and
       to_jsonb(new)-array['revision','author_user_id','updated_at'] =
       to_jsonb(old)-array['revision','author_user_id','updated_at'] and exists(
         select from private.class_maintenance_log l join public.courses c on c.id=l.course_id
         where c.id=new.course_id and c.lifecycle='archived' and c.class_scoped
           and l.action='transfer' and l.previous_author=old.author_user_id and l.successor=new.author_user_id
           and l.snapshot->'revision'=to_jsonb(old.revision)
       ) then return new; end if;
    raise insufficient_privilege;
  end if;
  perform 1 from public.courses where id=new.course_id and lifecycle<>'archived'
    and author_user_id=new.author_user_id for share;
  if not found then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function private.guard_class_draft() from public,anon,authenticated,service_role;
drop trigger require_open_class_draft on public.course_authoring_drafts;
create trigger require_open_class_draft before insert or update on public.course_authoring_drafts
  for each row when(new.payload->>'classPointVersion'='1') execute function private.guard_class_draft();
