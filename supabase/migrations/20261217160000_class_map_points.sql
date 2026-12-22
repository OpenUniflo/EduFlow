-- The map reads shared graph identities at the latest edition actually granted
-- per class/course. Authors see their own published point, never a student's work.
create view public.class_map_points with (security_invoker=true) as
with scopes as (
  select distinct on (a.student_id,a.class_id,a.course_id)
    a.student_id viewer_id,a.class_id,a.course_id,a.revision,false authored
  from public.class_course_access a
  join public.teaching_class_members m using(class_id,student_id)
  order by a.student_id,a.class_id,a.course_id,a.revision desc
), audience as (
  select * from scopes
  union all
  select c.author_user_id,null::uuid,p.course_id,max(p.revision),true
    from public.class_course_publications p
    join public.courses c on c.id=p.course_id
    join public.profiles u on u.id=c.author_user_id and u.role in ('teacher','admin')
    group by c.author_user_id,p.course_id
)
select distinct a.viewer_id,a.authored,a.class_id,a.course_id,a.revision,
  n.id node_id,v.id revision_id,v.title,v.description,v.node_type
from audience a join public.courses c on c.id=a.course_id
join public.class_course_point_positions p on (p.course_id,p.revision)=(a.course_id,a.revision)
join public.knowledge_node_revisions v on v.id=p.node_revision_id
join public.knowledge_nodes n on n.id=v.node_id
where c.lifecycle<>'archived' and n.scope='user' and n.status='active'
  and n.owner_id=c.author_user_id::text and n.provenance @>
    jsonb_build_array(jsonb_build_object('source','class-course','courseId',a.course_id));
revoke all on public.class_map_points from public,anon,authenticated;
grant select on public.class_map_points to service_role;
notify pgrst, 'reload schema';
