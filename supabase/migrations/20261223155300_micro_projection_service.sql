-- Internal route projections may have no JWT. The invoker view still calls
-- this predicate and must use published-only content for a null auth.uid().
grant execute on function private.my_edition_path(text,text,integer) to service_role;
