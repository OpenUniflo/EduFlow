-- Preview of existing visibility within a class, without learner identifiers.
create view public.class_point_audience with (security_invoker=true) as
select c.teacher_id, p.class_id,p.course_id,p.node_id,count(distinct p.viewer_id) as visible_count
from public.class_map_points p
join public.teaching_classes c on c.id=p.class_id
join public.courses s on s.id=p.course_id and s.author_user_id=c.teacher_id
where not p.authored
group by c.teacher_id,p.class_id,p.course_id,p.node_id;
revoke all on public.class_point_audience from public,anon,authenticated;
grant select on public.class_point_audience to service_role;
notify pgrst,'reload schema';
