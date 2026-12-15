-- Keep optional published paths from the original reference when borrowing a required path.
-- Each private node can reuse a formal Learn path for the same shared Knowledge.
-- Prefer its reference course, then one public alternative with an actual required path.
create or replace view public.private_course_resource_pool with (security_invoker=true) as
 select distinct t.id as course_id,t.owner_user_id,p.id,p.knowledge_id,p.required,p.revision,p.course_id as resource_course
 from public.courses t join public.curriculum_coverages cv on cv.course_id=t.id
 join lateral (
   select p0.course_id from public.micro_learning_paths p0 join public.courses c on c.id=p0.course_id
   where p0.knowledge_id=cv.node_id and c.lifecycle='published' and c.course_type='standard'
     and p0.status='published' and p0.mode='learn'
   group by p0.course_id order by bool_or(p0.required) desc,(p0.course_id is not distinct from t.source_course_id) desc,p0.course_id limit 1
 ) source on true join public.micro_learning_paths p on p.course_id in (source.course_id,t.source_course_id) and p.knowledge_id=cv.node_id
 join public.courses origin on origin.id=p.course_id and origin.lifecycle='published' and origin.course_type='standard' 
 where t.course_type='personal' and (t.owner_user_id=auth.uid() or current_user in ('service_role','supabase_admin','postgres'))
 and p.status='published' and p.mode='learn';
