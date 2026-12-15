-- The same verified rubric bindings supply the editor and learner routes.
create or replace view public.course_work_criterion_resources with (security_invoker=true) as
select g.course_id, c.knowledge_id as node_id, g.criterion_id, g.criterion_version,
       a.id as assignment_id, a.title, g.position, g.rubric_text
from public.personal_learning_goal_criteria g
join public.course_assignments a on a.course_id=g.course_id and a.id=g.assignment_id
join public.mastery_criteria c on c.id=g.criterion_id and c.version=g.criterion_version and c.status='active'
where jsonb_typeof(a.acceptance_criteria)='array'
  and case when a.mode='workflow' or a.experience->>'type'='workflow'
        then nullif(btrim(a.workflow_template_id),'') is not null
        else coalesce(a.experience->>'type','unified') in ('unified','code','trace') end
  and a.acceptance_criteria ->> g.position = g.rubric_text
  and exists (select from public.assignment_coverages cv where cv.course_id=a.course_id
    and cv.assignment_id=a.id and cv.node_id=c.knowledge_id);

revoke all on public.course_work_criterion_resources from public,anon,authenticated;
grant select on public.course_work_criterion_resources to service_role;

create or replace function public.course_assessment_readiness(p_course text,p_nodes text[] default null)
returns table(node_id text,id text,version integer,title text,teaching boolean,independent_check boolean,work jsonb)
language sql stable security invoker set search_path='' as $$
  select r.*,coalesce((select jsonb_agg(jsonb_build_object('assignmentId',w.assignment_id,'title',w.title,
    'position',w.position,'rubric',w.rubric_text) order by w.assignment_id,w.position)
    from public.course_work_criterion_resources w where w.course_id=p_course and w.node_id=r.node_id
      and w.criterion_id=r.id and w.criterion_version=r.version),'[]'::jsonb)
  from public.course_standard_readiness(p_course,p_nodes) r
$$;

create or replace function public.preview_course_assessment_readiness(p_course text,p_revision integer)
returns table(node_id text,id text,version integer,title text,teaching boolean,independent_check boolean,work jsonb)
language plpgsql security invoker set search_path='' as $$
declare projected jsonb;
begin
  begin
    perform public.publish_course_authoring_draft(p_course,p_revision);
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into projected
      from public.course_assessment_readiness(p_course) r;
    raise exception using errcode='ZC001',message='rollback_readiness_preview';
  exception when sqlstate 'ZC001' then null;
  end;
  return query select r.* from jsonb_to_recordset(projected) as r(
    node_id text,id text,version integer,title text,teaching boolean,independent_check boolean,work jsonb);
end $$;
revoke all on function public.course_assessment_readiness(text,text[]),public.preview_course_assessment_readiness(text,integer) from public,anon,authenticated;
grant execute on function public.course_assessment_readiness(text,text[]),public.preview_course_assessment_readiness(text,integer) to service_role;

