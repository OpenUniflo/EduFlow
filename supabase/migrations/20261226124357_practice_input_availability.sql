-- Availability is not a selection or a claim of use. Only the server may
-- validate candidate values against the exact field schema. A platform
-- task can request a summary before opening its own output scope.
create function public.practice_input_candidates(
  p_actor uuid,p_course text,p_task text,p_delivery uuid,p_release uuid
) returns table(input text,required boolean,kind text,field_value jsonb,source_schema jsonb,
                supplied boolean,partial boolean)
language sql stable security definer set search_path='' as $$
  with target as (
    select t.scope,t.task_id,t.contract
      from private.available_output_tasks t
      where p_course is null and p_task is null
        and (t.student_id,t.id,t.release_id)=(p_actor,p_delivery,p_release)
    union all
    select jsonb_build_array('platform',c.id,coalesce(e.revision,c.revision)),a.id,a.output_contract
      from public.courses c
      left join lateral public.platform_course_editions(p_actor,array[c.id]) e on true
      join lateral public.practice_tasks(p_actor,c.id) a on a.course_id=c.id and a.id=p_task
      where p_delivery is null and p_release is null and c.id=p_course and c.lifecycle='published'
        and c.course_type='standard' and not c.class_scoped
  ), requested as (
    select t.scope,t.task_id,f.ref,f.ord from target t
      cross join lateral jsonb_array_elements(case when jsonb_typeof(t.contract->'references')='array'
        then t.contract->'references' end) with ordinality f(ref,ord)
      where f.ord<=32
  ), candidates as materialized (
    -- Take only declared, authorized versions. Prefer a recent candidate
    -- for each input before allocating the remaining validation budget.
    select r.ref,r.ord,x.*,row_number() over(partition by r.ord order by x.created_at desc,x.id desc) pos
      from requested r left join lateral (
        select o.id,o.created_at,o.digest,o.delivery_id,o.output_id,s.course_id,s.task_id,s.platform,s.release_id,
          s.task_id=r.task_id as own,s.contract
        from private.available_output_tasks s
        join private.practice_outputs o on (o.delivery_id,o.release_id)=(s.id,s.release_id)
        where s.student_id=p_actor and s.scope=r.scope and o.revoked_at is null
          and private.matches_practice_source(r.ref,s.task_id,o.output_id,s.task_id=r.task_id)
        order by o.created_at desc,o.id desc limit 13
      ) x on true
  ), ranked as (
    select c.*,row_number() over(order by c.pos,c.ord) as slot from candidates c
  ), platform_tasks as materialized (
    select a.id,a.course_id,a.practice_settings,a.mode from
      (select distinct course_id from ranked where platform) src,
      lateral public.practice_tasks(p_actor,src.course_id) a
  ), data as (
    select k.*,b.body,
      case when k.platform then coalesce(a.practice_settings,'{}')||jsonb_build_object('mode',case when a.mode='workflow' then 'workflow' else 'instruction' end)
           else r.requirements end declaration
    from ranked k
    left join private.practice_output_bodies b on k.slot<=40 and k.pos<=12 and (b.delivery_id,b.digest)=(k.delivery_id,k.digest)
    left join public.class_task_releases r on not k.platform and r.id=k.release_id
    left join platform_tasks a on k.platform and (a.course_id,a.id)=(k.course_id,k.task_id)
  ), fields as (
    select d.*,d.body->>'type' as data_type,
      case when not d.own and port.value->>'type' <> 'workflow' then
        case when d.declaration->>'mode'='instruction' then
          case when port.value->>'field'='answer' then '{"type":"string"}'::jsonb end
        else coalesce(d.declaration->'outputSchema',d.declaration#>'{starter,root,definition,outputSchema}')
          #>array['properties',port.value->>'field'] end
      end as spec,
      case when d.digest is distinct from encode(sha256(convert_to(d.body::text,'UTF8')),'hex') then false
        when d.own then d.body->>'type' in ('text','json')
        else d.body->>'type'=port.value->>'type' and
          (d.body->>'type'<>'workflow' or d.body#>>'{value,pack,format}'='eduflow.workflow') end as declared
    from data d left join lateral (
      select outp.value from jsonb_array_elements(case when jsonb_typeof(d.contract->'outputs')='array'
        then d.contract->'outputs' end) outp
      where not d.own and outp.value->>'id'=d.output_id limit 1
    ) port on true
  ), bounded as (
    -- A missing value after truncation is unknown, never evidence of absence.
    select f.*,f.pos>12 or f.slot>40 or sum(
      case when f.declared then coalesce(octet_length(f.spec::text),0)
        +case when f.data_type='workflow' then 0 else coalesce(octet_length((f.body->'value')::text),0) end
      else 0 end) over(order by f.pos,f.ord)>2097152 as over_budget
    from fields f
  )
  select ref->>'input',coalesce((ref->>'required')::boolean,false),
    case when declared and not over_budget then data_type end,
    case when declared and not over_budget and data_type in ('json','text') then body->'value' end,
    case when declared and not over_budget then spec end,coalesce(own,false),
    id is not null and over_budget
  from bounded order by pos,ord
$$;
revoke all on function public.practice_input_candidates from public,anon,authenticated;
grant execute on function public.practice_input_candidates to service_role;
notify pgrst,'reload schema';
