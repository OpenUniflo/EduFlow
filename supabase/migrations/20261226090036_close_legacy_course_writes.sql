-- Apply after the application uses save_course_draft and the authenticated
-- publication entry points. Existing internal publication calls run as owner.
revoke insert,update on public.course_authoring_drafts from public,anon,authenticated,service_role;
revoke all on function public.publish_course_authoring_draft_base(text,integer),
  public.publish_course_authoring_draft(text,integer) from public,anon,authenticated,service_role;
revoke all on function public.preview_authored_resource_readiness(text,integer),
  public.preview_course_assessment_readiness(text,integer),public.preview_public_copies(text,integer,uuid,jsonb)
  from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
