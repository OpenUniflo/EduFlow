-- Each private node can reuse a formal Learn path for the same shared Knowledge.
-- Prefer its reference course, then one public alternative with an actual required path.
create view public.private_course_resource_pool with (security_invoker=true) as
 select distinct t.id as course_id,t.owner_user_id,p.id,p.knowledge_id,p.required,p.revision,p.course_id as resource_course
 from public.courses t join public.curriculum_coverages cv on cv.course_id=t.id
 join lateral (
   select p0.course_id from public.micro_learning_paths p0 join public.courses c on c.id=p0.course_id
   where p0.knowledge_id=cv.node_id and c.lifecycle='published' and c.course_type='standard'
     and p0.status='published' and p0.mode='learn'
   group by p0.course_id order by bool_or(p0.required) desc,(p0.course_id is not distinct from t.source_course_id) desc,p0.course_id limit 1
 ) source on true join public.micro_learning_paths p on p.course_id=source.course_id and p.knowledge_id=cv.node_id
 where t.course_type='personal' and (t.owner_user_id=auth.uid() or current_user in ('service_role','supabase_admin','postgres'))
 and p.status='published' and p.mode='learn';
revoke all on public.private_course_resource_pool from public,anon;
grant select on public.private_course_resource_pool to authenticated,service_role;
create or replace view public.personal_course_micro_references with (security_invoker=true) as
 select p.course_id,p.owner_user_id,p.id,p.knowledge_id,p.required,p.revision,p.resource_course
 from public.private_course_resource_pool p join public.courses t on t.id=p.course_id where t.lifecycle='published';
-- Evaluate course resources independently of a particular learner or assignment.
create or replace function public.course_standard_readiness(p_course text, p_nodes text[] default null)
returns table(node_id text, id text, version integer, title text, teaching boolean, independent_check boolean)
language sql stable security invoker set search_path='' as $$
 with target as (
   select id,source_course_id,course_type from public.courses where id=p_course
 ), nodes as (
   select distinct c.node_id from public.curriculum_coverages c where c.course_id=p_course and p_nodes is null
   union select unnest(p_nodes)
 ), paths as (
   select p.* from public.micro_learning_paths p join nodes n on n.node_id=p.knowledge_id cross join target t
   where p.status='published' and p.mode='learn' and (p.course_id=t.id or
     (t.course_type='personal' and exists(select from public.private_course_resource_pool pool where pool.course_id=t.id and pool.id=p.id)))
 ), steps as (
   select p.id as path_id,p.revision,p.knowledge_id,s.id,s.kind,s.interaction,
     count(*) over(partition by p.id) as step_count
   from paths p join public.micro_units u on u.path_id=p.id join public.micro_steps s on s.unit_id=u.id
 ), bindings as (
   select s.knowledge_id,m.criterion_id,m.criterion_version,m.purpose='instruction' as teaching,
     m.purpose='evidence' and s.step_count=1 and s.kind='check' and s.interaction is not null as independent_check
   from steps s join public.micro_step_criteria m on m.step_id=s.id
   union all
   select p.knowledge_id,a.criterion_id,a.criterion_version,true,false from paths p
   join public.course_criterion_activities a on a.path_id=p.id and a.path_revision=p.revision and a.course_id=p.course_id
   where a.purpose in ('guided','example') and exists(select from steps s where s.path_id=p.id)
 )
 select n.node_id,c.id,c.version,coalesce(c.title,k.title),coalesce(bool_or(b.teaching),false),
        coalesce(bool_or(b.independent_check),false)
 from nodes n join public.knowledge_nodes k on k.id=n.node_id
 left join public.mastery_criteria c on c.knowledge_id=n.node_id and c.status='active' and c.required
 left join bindings b on b.knowledge_id=n.node_id and b.criterion_id=c.id and b.criterion_version=c.version
 group by n.node_id,c.id,c.version,c.title,k.title order by n.node_id,c.id,c.version
$$;
revoke all on function public.course_standard_readiness(text,text[]) from public,anon,authenticated;
grant execute on function public.course_standard_readiness(text,text[]) to service_role;
