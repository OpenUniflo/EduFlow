-- Preserve the authorization error for an absent grant, including the
-- wrong principal. A lookup miss must never report a database failure.
create or replace function public.observe_class_reading(p_actor uuid,p_access uuid,p_point text,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.class_course_access; req record;
begin
  select * into a from public.class_course_access where id=p_access and student_id=p_actor for share;
  if not found then raise insufficient_privilege; end if;
  select * into req from private.reading_requirement(a.course_id,a.revision,p_point);
  if not found then raise insufficient_privilege; end if;
  return private.observe_reading(p_actor,p_access,null,req.revision_id,req.seconds,p_token);
end $$;
