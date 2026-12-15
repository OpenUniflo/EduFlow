-- Number distinct rounds, not revisions or student submissions. No history is rewritten.
create view public.class_task_rounds with (security_invoker=true) as
select class_id, course_id, task_id, round_id, min(published_at) as opened_at,
  row_number() over(partition by class_id,course_id,task_id order by min(published_at), round_id)::integer as ordinal
from public.class_task_releases
group by class_id,course_id,task_id,round_id;
revoke all on public.class_task_rounds from public, anon, authenticated;
grant select on public.class_task_rounds to service_role;

create or replace function public.classwork_navigation(p_actor uuid)
returns table(assigned bigint, todo bigint, pending bigint)
language sql stable security invoker set search_path='' as $$
  with roster as (
    select d.student_id,c.teacher_id,m.student_id is not null as current_member,
       row_number() over(partition by d.student_id,r.class_id,r.course_id,r.task_id order by r.ordinal desc) as position,
       (select s.status from public.class_task_submissions s
        where s.delivery_id=d.id and s.withdrawn_at is null
        order by s.created_at desc,s.id desc limit 1) as status
    from public.class_task_deliveries d
    join public.class_task_rounds r on r.round_id=d.round_id
    join public.teaching_classes c on c.id=r.class_id
    left join public.teaching_class_members m on m.class_id=r.class_id and m.student_id=d.student_id
    where d.student_id=p_actor or c.teacher_id=p_actor
  )
  select count(*) filter(where student_id=p_actor and current_member and position=1),
    count(*) filter(where student_id=p_actor and current_member and position=1 and (status is null or status='needs_revision')),
    count(*) filter(where teacher_id=p_actor and status='submitted') from roster
$$;

-- Lock and verify the preview before delegating to the existing roster/draft checks.
create function public.publish_selected_class_tasks(p_actor uuid,p_class uuid,p_course text,p_revision int,p_map jsonb,p_tasks jsonb,p_mode text,p_expected_members uuid[],p_request uuid,p_expected jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare task jsonb; last_round uuid; expected uuid;
begin
 perform 1 from public.teaching_classes where id=p_class and teacher_id=p_actor for update;
 if not found then raise insufficient_privilege; end if;
 for task in select value from jsonb_array_elements(p_tasks) loop
   if not (p_expected ? (task->>'id')) then raise serialization_failure; end if;
   expected:=(p_expected->>(task->>'id'))::uuid;
   select round_id into last_round from public.class_task_rounds
   where class_id=p_class and course_id=p_course and task_id=task->>'id' order by ordinal desc limit 1;
   if last_round is distinct from expected and
      last_round is distinct from md5(p_class::text||p_course||p_request::text||(task->>'id'))::uuid
   then raise serialization_failure; end if;
 end loop;
 perform public.publish_class_tasks(p_actor,p_class,p_course,p_revision,p_map,p_tasks,p_mode,p_expected_members,p_request);
end $$;
revoke all on function public.publish_selected_class_tasks(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid,jsonb) from public,anon,authenticated;
grant execute on function public.publish_selected_class_tasks(uuid,uuid,text,int,jsonb,jsonb,text,uuid[],uuid,jsonb) to service_role;
notify pgrst, 'reload schema';
