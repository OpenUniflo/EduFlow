-- Only owner-scoped historical attribution. No current assignment, solution,
-- student response, evaluator settings or private edition content is returned.
create function public.owner_attempt_locations(p_actor uuid,p_attempts uuid[])
returns table(attempt_id uuid,assignment_title text,course_title text,revision text,placement jsonb,
  coverage jsonb,positions jsonb,lessons jsonb,chapters jsonb)
language sql stable security definer set search_path='' as $$
  select a.id,t.terms->>'title',e.content#>>'{courses,title}',t.course_revision,t.terms->'placement',
    t.terms->'coverage',
    (select jsonb_agg(jsonb_build_object('id',p->>'id','lesson_id',p->>'lesson_id',
      'node_id',p->>'node_id','role',p->>'role','display_order',p->'display_order'))
      from jsonb_array_elements(e.content->'curriculum_coverages') p
      where p->>'node_id'=t.terms#>>'{placement,nodeId}' or exists(
        select from jsonb_array_elements(t.terms->'coverage') link where link->>0=p->>'node_id')),
    (select jsonb_agg(jsonb_build_object('id',l->>'id','chapter_id',l->>'chapter_id','display_order',l->'display_order'))
      from jsonb_array_elements(e.content->'curriculum_lessons') l),
    (select jsonb_agg(jsonb_build_object('id',c->>'id','display_order',c->'display_order'))
      from jsonb_array_elements(e.content->'curriculum_chapters') c)
  from public.learning_attempts a join private.platform_attempt_terms t on t.attempt_id=a.id
    left join private.platform_editions e on e.course_id=a.course_id and e.revision=t.course_revision
  where a.user_id=p_actor and a.id=any(p_attempts)
$$;
revoke all on function public.owner_attempt_locations(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.owner_attempt_locations(uuid,uuid[]) to service_role;
notify pgrst,'reload schema';
