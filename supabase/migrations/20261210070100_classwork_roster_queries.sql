-- Return one receipt per delivery. The API has already scoped the delivery IDs to the user.
create function public.classwork_latest_receipts(p_deliveries uuid[]) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(latest)),'[]') from (
   select distinct on(delivery_id) id,delivery_id,created_at,status,metrics,feedback
   from public.class_task_submissions where delivery_id=any(p_deliveries)
   order by delivery_id,created_at desc,id desc
 ) latest
$$;
create function public.classwork_teacher_classes(p_actor uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'students',(
   select coalesce(jsonb_agg(jsonb_build_object('id',m.student_id,'name',p.display_name,'number',coalesce(d.student_number,'')) order by p.display_name,m.student_id),'[]')
   from public.teaching_class_members m join public.profiles p on p.id=m.student_id
   left join public.teaching_student_directory d on d.teacher_id=p_actor and d.student_id=m.student_id
   where m.class_id=c.id
 )) order by c.name,c.id),'[]') from public.teaching_classes c where c.teacher_id=p_actor
$$;
revoke all on function public.classwork_latest_receipts(uuid[]),public.classwork_teacher_classes(uuid) from public,anon,authenticated;
grant execute on function public.classwork_latest_receipts(uuid[]),public.classwork_teacher_classes(uuid) to service_role;
