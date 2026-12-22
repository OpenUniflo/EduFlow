-- An approved, pinned activity is learnable even without a separate article.
-- Failure to materialize every approved path still rolls back the publication.
do $$
declare src text;
begin
  select pg_get_functiondef(oid) into strict src from pg_proc where pronamespace='public'::regnamespace and proname='publish_class_course';
  src:=replace(src,$old$or nd ? 'revisionId'$old$,
    $new$or nd ? 'revisionId' or exists(select from jsonb_array_elements(p_map->'courseMicro') activity
      where activity->>'pointId'=nd->>'id' and activity ? 'draftId')$new$);
  if strpos(src,'courseMicro')=0 then raise exception 'Unexpected class publication function'; end if;
  execute src;
end $$;
notify pgrst,'reload schema';
