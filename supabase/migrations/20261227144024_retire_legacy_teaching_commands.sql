-- Existing grants, progress, evidence and creation briefs are unchanged.
-- The class progress reader now filters the full issued projection at the caller.
drop function public.assert_micro_context(uuid,text,text,uuid,text[],text) restrict;
drop function public.backfill_micro_learning_state() restrict;
drop function public.class_micro_progress(uuid) restrict;
drop function public.create_personal_course_draft(uuid,text,text,text[],jsonb) restrict;

-- The verified attempt still completes accepted steps as its owner.
revoke execute on function public.record_micro_step_completion_v2(uuid,text,text,text,text,text[],uuid) from service_role;
notify pgrst,'reload schema';
