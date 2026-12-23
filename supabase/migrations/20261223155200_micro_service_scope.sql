-- Invoker-rights transactions cannot look up private schema names. Keep
-- that restriction and expose only the version predicate to the service.
revoke all on function private.edition_path(uuid,text,text,integer) from service_role;
create function public.micro_edition_match(student uuid,course text,path text,version integer)
returns boolean language sql stable security definer set search_path='' as $$
  select private.edition_path(student,course,path,version)
$$;
revoke all on function public.micro_edition_match(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.micro_edition_match(uuid,text,text,integer) to service_role;
do $$
declare f regprocedure;
begin
  f:='public.start_micro_for_route_v2(uuid,text,text,uuid,text[])'::regprocedure;
  execute replace(pg_get_functiondef(f),'private.edition_path(','public.micro_edition_match(');
  f:='public.validate_learning_interaction_link()'::regprocedure;
  execute replace(pg_get_functiondef(f),'private.my_edition_path(','public.micro_edition_match(new.user_id,');
end $$;
