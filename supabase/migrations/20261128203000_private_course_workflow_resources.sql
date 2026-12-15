-- Private courses reference a published, self-contained source exercise. Runs and results stay owned by the learner.
create table public.private_workflow_assignments (
 course_id text not null, assignment_id text not null, source_course text not null, source_assignment text not null,
 resource_version text not null,
 primary key(course_id,source_course,source_assignment), unique(course_id,assignment_id),
 foreign key(course_id,assignment_id) references public.course_assignments(course_id,id) on delete cascade
);
alter table public.private_workflow_assignments enable row level security;
revoke all on public.private_workflow_assignments from public,anon,authenticated;
grant select,insert on public.private_workflow_assignments to service_role;

create function public.available_private_workflows(p_owner uuid,p_course text)
returns table(source_course text,source_assignment text,title text,requirements jsonb,deliverable text,rubric jsonb,resource_version text)
language sql stable security invoker set search_path='' as $$
 select a.course_id,a.id,a.title,a.requirements,a.expected_output,a.acceptance_criteria,
 encode(sha256(convert_to(jsonb_build_array(to_jsonb(a),t.definition,t.dependency_manifest,
 (select jsonb_agg(to_jsonb(ac) order by ac.id) from public.assignment_coverages ac where ac.course_id=a.course_id and ac.assignment_id=a.id),
 (select jsonb_agg(to_jsonb(g) order by g.criterion_id) from public.personal_learning_goal_criteria g where g.course_id=a.course_id and g.assignment_id=a.id))::text,'UTF8')),'hex')
 from public.courses private join public.courses source on source.id=private.source_course_id and source.lifecycle='published' and source.course_type='standard'
 join public.course_assignments a on a.course_id=source.id and a.mode='workflow'
 join public.workflow_templates t on t.id=a.workflow_template_id and t.purpose='course' and t.definition->>'schemaVersion'='2.0'
 where private.id=p_course and private.owner_user_id=p_owner and private.course_type='personal' and private.lifecycle='published'
 and coalesce(a.inherited_outputs,'[]'::jsonb)='[]'::jsonb
 and not exists(select from public.assignment_dependencies d where d.course_id=a.course_id and d.target_assignment_id=a.id and d.strength='hard')
 and exists(select from public.assignment_coverages ac where ac.course_id=a.course_id and ac.assignment_id=a.id)
 and not exists(select from public.assignment_coverages ac where ac.course_id=a.course_id and ac.assignment_id=a.id and
 not exists(select from public.curriculum_coverages pc where pc.course_id=private.id and pc.node_id=ac.node_id))
 order by a.display_order,a.id
$$;
create function public.adopt_private_workflow(p_owner uuid,p_course text,p_source text,p_version text)
returns text language plpgsql security invoker set search_path='' as $$
declare target public.courses%rowtype; src public.course_assignments%rowtype; work text; version_key text;
begin
 select * into strict target from public.courses where id=p_course and course_type='personal' and lifecycle='published' and owner_user_id=p_owner for update;
 select assignment_id into work from public.private_workflow_assignments where course_id=p_course and source_assignment=p_source and source_course=target.source_course_id;
 if found then return work; end if;
 select * into strict src from public.course_assignments where course_id=target.source_course_id and id=p_source for share;
 select resource_version into strict version_key from public.available_private_workflows(p_owner,p_course) where source_assignment=p_source;
 if p_version is distinct from version_key then raise exception 'resource_changed' using errcode='40001';end if;
 work:=gen_random_uuid()::text;
 insert into public.course_assignments(course_id,id,display_order,title,description,requirements,expected_output,acceptance_criteria,mode,workflow_template_id,estimated_minutes,workflow_input)
 values(p_course,work,(select coalesce(max(display_order),0)+1 from public.course_assignments where course_id=p_course),src.title,src.description,src.requirements,src.expected_output,src.acceptance_criteria,'workflow',src.workflow_template_id,src.estimated_minutes,src.workflow_input);
 insert into public.assignment_coverages(course_id,id,assignment_id,node_id,role,required)
 select p_course,gen_random_uuid()::text,work,node_id,role,required from public.assignment_coverages where course_id=src.course_id and assignment_id=src.id;
 insert into public.personal_learning_goal_criteria(course_id,assignment_id,criterion_id,criterion_version,rubric_text,position)
 select p_course,work,g.criterion_id,g.criterion_version,g.rubric_text,g.position from public.personal_learning_goal_criteria g
 join public.mastery_criteria m on m.id=g.criterion_id and m.version=g.criterion_version and m.status='active'
 where g.course_id=src.course_id and g.assignment_id=src.id and src.acceptance_criteria ? g.rubric_text;
 insert into public.private_workflow_assignments values(p_course,work,src.course_id,src.id,version_key);
 return work;
end $$;
revoke all on function public.available_private_workflows(uuid,text),public.adopt_private_workflow(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.available_private_workflows(uuid,text),public.adopt_private_workflow(uuid,text,text,text) to service_role;
