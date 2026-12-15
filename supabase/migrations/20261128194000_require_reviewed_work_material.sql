-- Superseded unadopted drafts cannot be adopted through an old open browser.
create or replace function public.check_adopted_work_format() returns trigger language plpgsql set search_path='' as $$
begin
 if old.assignment_id is null and new.assignment_id is not null and new.format_version<4 then
   raise exception 'stale_private_work_draft';
 end if;
 return new;
end $$;
