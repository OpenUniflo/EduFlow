-- Only for the scratch class created by rehearse-local.sh.
-- Exercise real write paths on the still authorized second class after backup.
do $$
declare
  a public.class_course_access;
  edition jsonb;
  teacher uuid;
  d public.class_task_deliveries;
  answer jsonb:='{"version":2,"response":{"kind":"answer","text":"First"}}';
  attempt uuid;
  request uuid:=gen_random_uuid();
begin
  select * into strict a from public.class_course_access;
  select author_user_id into strict teacher from public.courses where id=a.course_id;
  select course_map into strict edition from public.class_course_editions
    where course_id=a.course_id and revision=a.revision;
  perform public.publish_class_course(teacher,a.class_id,a.course_id,a.revision,edition,
    '[{"id":"practice","mode":"instruction","title":"Sample task","completionCriterion":"submitted","acceptanceCriteria":["Complete"]}]',
    'update',array[a.student_id],gen_random_uuid(),'{"practice":null}');
  select * into strict d from public.visible_class_deliveries where student_id=a.student_id;
  perform public.start_class_delivery(a.student_id,d.id,d.release_id);
  if current_setting('eduflow.race_test',true)='on' then return; end if;
  attempt:=public.submit_class_artifact(a.student_id,d.id,d.release_id,request,answer);
  if public.submit_class_artifact(a.student_id,d.id,d.release_id,request,answer)<>attempt
    then raise exception 'Lost receipt after retry'; end if;
  perform public.review_class_submission(teacher,attempt,d.release_id,gen_random_uuid(),'Please revise',
      '[{"index":0,"rubric":"Complete","passed":false,"evidence":"Please revise"}]');
  attempt:=public.submit_class_artifact(a.student_id,d.id,d.release_id,gen_random_uuid(),
    jsonb_set(answer,'{response,text}','"Second"'));
  perform public.withdraw_class_submission(a.student_id,attempt,'panel');
  attempt:=public.submit_class_artifact(a.student_id,d.id,d.release_id,gen_random_uuid(),
    jsonb_set(answer,'{response,text}','"Third"'));
  perform public.review_class_submission(teacher,attempt,d.release_id,gen_random_uuid(),'Reviewed',
      '[{"index":0,"rubric":"Complete","passed":true,"evidence":"Reviewed"}]');
end $$;
