-- After the edition-aware activity command and its callers are in service,
-- both tables retain learner-owned reads. No client can independently
-- activate a course, repoint a lesson or manufacture reading events.
revoke all on public.user_course_states, public.user_material_states from public, anon;
revoke insert, update, delete, truncate, references, trigger, maintain
  on public.user_course_states, public.user_material_states from authenticated;

drop policy user_course_states_own_all on public.user_course_states;
create policy user_course_states_own_read on public.user_course_states
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy user_material_states_own_all on public.user_material_states;
create policy user_material_states_own_read on public.user_material_states
  for select to authenticated using ((select auth.uid()) = user_id);
notify pgrst,'reload schema';
