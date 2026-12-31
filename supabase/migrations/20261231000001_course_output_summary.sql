set local lock_timeout='2s';

-- Keep the two existing task-pair readers and their authorization predicates.
-- Expose the original use key only inside the private view.
create or replace view private.active_output_links as
select a.student_id,a.course_id,a.scope,a.platform,a.task_id as source_task,b.task_id as target_task,
  a.id as source_delivery,b.id as target_delivery,l.basis,l.source_id,l.result_id,l.input
from private.practice_output_links l
join private.practice_outputs dest on dest.id=l.result_id and dest.revoked_at is null
join private.practice_outputs src on src.id=l.source_id and src.revoked_at is null
join private.available_output_tasks b on b.id=dest.delivery_id and b.release_id=dest.release_id
join private.available_output_tasks a on a.id=src.delivery_id and a.release_id=src.release_id
  and a.platform=b.platform and a.student_id=b.student_id and a.scope=b.scope;
revoke all on private.active_output_links from public,anon,authenticated,service_role;

-- One read snapshot for both versions and links. Missing authority returns
-- NULL, distinct from an authorized course with no saved versions. Delivery
-- IDs only narrow the grant to the rounds selected by the issued course map.
create function public.course_output_summary(
  p_actor uuid,p_course text,p_revision text,p_access uuid,p_deliveries uuid[]
) returns jsonb language sql stable security definer set search_path='' as $$
  with edition as (
    select a.class_id
    from public.class_course_access a
    where a.id=p_access and a.student_id=p_actor and a.course_id=p_course
      and a.revision::text=p_revision and p_deliveries is not null
    union all
    select null::uuid
    from public.courses c
    left join lateral public.platform_course_editions(p_actor,array[c.id]) e on true
    where p_access is null and p_deliveries is null and p_actor is not null
      and c.id=p_course and c.lifecycle='published' and c.course_type='standard' and not c.class_scoped
      and coalesce(e.revision,c.revision)=p_revision
  ), versions as materialized (
    select o.id,t.task_id,o.output_id,o.version,o.created_at,
      case when not t.platform then t.id end as delivery_id,
      case when not t.platform then (t.scope->>4)::integer end as round_number
    from edition e
    join private.available_output_tasks t on t.student_id=p_actor and t.course_id=p_course
      and ((e.class_id is null and t.platform and t.scope=jsonb_build_array('platform',p_course,p_revision))
        or (not t.platform and t.scope->>1=e.class_id::text and t.scope->>3=p_revision
            and t.id=any(p_deliveries)))
    join private.practice_outputs o on (o.delivery_id,o.release_id)=(t.id,t.release_id)
      and o.revoked_at is null
  ), uses as materialized (
    select l.source_id,l.result_id,l.input,l.basis
    from private.active_output_links l
    join versions src on src.id=l.source_id
    join versions dest on dest.id=l.result_id
    where l.student_id=p_actor and l.course_id=p_course and l.platform=(p_access is null)
  )
  select jsonb_build_object(
    'versions',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id',v.id,'taskId',v.task_id,'outputId',v.output_id,'version',v.version,
      'createdAt',v.created_at,'deliveryId',v.delivery_id,'roundNumber',v.round_number
    )) order by v.created_at desc,v.id) from versions v
      -- A private self input is not a product. Only identify a pinned source.
      where left(v.output_id,7)<>'@input/' or v.id in (select source_id from uses)),'[]'::jsonb),
    'uses',coalesce((select jsonb_agg(jsonb_build_object(
      'sourceId',u.source_id,'targetId',u.result_id,'input',u.input,'basis',u.basis
    ) order by u.result_id,u.input) from uses u),'[]'::jsonb)
  ) from edition
$$;
revoke all on function public.course_output_summary(uuid,text,text,uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.course_output_summary(uuid,text,text,uuid,uuid[]) to service_role;
notify pgrst,'reload schema';
