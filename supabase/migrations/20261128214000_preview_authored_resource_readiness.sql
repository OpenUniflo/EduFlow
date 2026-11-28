-- The studio can replace whole Micro definitions. Count the resources its actual
-- publisher would retain. Roll back the nested transaction, including progress,
-- lifecycle and revision, before returning the report to the editor.
create function public.preview_authored_resource_readiness(p_course text, p_revision integer)
returns table(node_id text,id text,version integer,title text,teaching boolean,independent_check boolean)
language plpgsql security invoker set search_path = '' as $$
declare projected jsonb;
begin
  begin
    perform public.publish_course_authoring_draft(p_course,p_revision);
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into projected
      from public.course_standard_readiness(p_course) r;
    raise exception using errcode='ZC001', message='rollback_readiness_preview';
  exception when sqlstate 'ZC001' then null;
  end;
  return query select r.* from jsonb_to_recordset(projected) as r(
    node_id text,id text,version integer,title text,teaching boolean,independent_check boolean);
end $$;
revoke all on function public.preview_authored_resource_readiness(text,integer) from public,anon,authenticated;
grant execute on function public.preview_authored_resource_readiness(text,integer) to service_role;
