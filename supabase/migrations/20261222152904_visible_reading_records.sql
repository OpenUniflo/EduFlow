-- One reading acknowledgment per student, edition and point. A fresh grant
-- can restore a link, but does not mint a new activity or change its timestamp.
create view public.visible_class_readings with (security_invoker=true) as
select r.student_id,r.course_id,r.revision,r.completed_at,r.node_id,a.id access_id,
  c.name class_name,e.course_map->>'title' course_title,p.title,
  encode(sha256(convert_to(jsonb_build_array(r.student_id,r.class_id,r.course_id,r.revision,r.node_id)::text,'UTF8')),'hex') event_key
from public.class_point_readings r
join public.class_course_access a using(student_id,class_id,course_id,revision)
join public.teaching_class_members m using(student_id,class_id)
join public.teaching_classes c on c.id=r.class_id
join public.class_course_editions e on e.course_id=r.course_id and e.revision=r.revision
cross join lateral (
  select nd->>'title' title
  from jsonb_array_elements(e.course_map->'chapters') with ordinality chapters(ch,ci),
    jsonb_array_elements(ch->'nodes') with ordinality nodes(nd,ni)
  where nd->>'id'=r.node_id and nd->'readingRequired'='true'::jsonb
  order by ci,ni limit 1
) p;
revoke all on public.visible_class_readings from public,anon,authenticated;
grant select on public.visible_class_readings to service_role;
notify pgrst,'reload schema';
