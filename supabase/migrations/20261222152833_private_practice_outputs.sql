-- Opt-in snapshots are private to the learner, delivery and release. No
-- class roster, catalog or instructor query has direct access to payloads.
create table private.practice_output_bodies (
  delivery_id uuid not null references public.class_task_deliveries(id),
  digest text not null,
  body jsonb not null check(octet_length(body::text) <= 1048576),
  primary key(delivery_id,digest)
);
create table private.practice_outputs (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null,
  release_id uuid not null references public.class_task_releases(id),
  output_id text not null,
  request_id uuid not null,
  version int not null check(version>0),
  digest text not null,
  created_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  foreign key(delivery_id,digest) references private.practice_output_bodies(delivery_id,digest),
  unique(delivery_id,request_id),
  unique(delivery_id,release_id,output_id,version)
);
alter table private.practice_output_bodies enable row level security;
alter table private.practice_outputs enable row level security;
revoke all on private.practice_outputs,private.practice_output_bodies from public,anon,authenticated,service_role;

create function public.save_practice_output(p_actor uuid,p_delivery uuid,p_release uuid,
  p_output text,p_request uuid,p_body jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  declaration jsonb;
  previous private.practice_outputs;
  fingerprint text;
  next_version int;
  result uuid;
begin
  perform 1 from public.class_task_deliveries d where d.id=p_delivery
    and d.student_id=p_actor and d.release_id=p_release and d.started_at is not null for update;
  if not found then raise insufficient_privilege; end if;
  perform 1 from public.class_course_access a join public.class_task_releases r
    on (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision)
    where a.student_id=p_actor and r.id=p_release for key share of a;
  if not found then raise insufficient_privilege; end if;
  select item into declaration from public.class_task_releases r,
    jsonb_array_elements(r.requirements#>'{outputContract,outputs}') item
    where r.id=p_release and item->>'id'=p_output;
  if declaration is null then raise insufficient_privilege; end if;
  if (jsonb_typeof(p_body)='object' and p_body->>'type'=declaration->>'type'
    and p_body ? 'value' and p_body - array['type','value','runId','caseId','generatedAt']='{}'
    and case p_body->>'type'
      when 'text' then jsonb_typeof(p_body->'value')='string' and length(btrim(p_body->>'value'))>0
      when 'json' then jsonb_typeof(p_body->'value') in ('number','boolean','array','object')
      when 'workflow' then p_body#>>'{value,pack,format}'='eduflow.workflow'
      else false end) is not true then raise invalid_parameter_value; end if;
  fingerprint:=encode(sha256(convert_to(p_body::text,'UTF8')),'hex');
  select * into previous from private.practice_outputs
    where delivery_id=p_delivery and request_id=p_request;
  if found then
    if previous.output_id=p_output and previous.release_id=p_release and previous.digest=fingerprint
      and previous.revoked_at is null then return previous.id; end if;
    raise serialization_failure;
  end if;
  insert into private.practice_output_bodies values(p_delivery,fingerprint,p_body)
    on conflict do nothing;
  select coalesce(max(version),0)+1 into next_version from private.practice_outputs
    where delivery_id=p_delivery and release_id=p_release and output_id=p_output;
  insert into private.practice_outputs(delivery_id,release_id,output_id,request_id,version,digest)
    values(p_delivery,p_release,p_output,p_request,next_version,fingerprint) returning id into result;
  return result;
end $$;

-- Each practice has its own round id. Compare round ordinals within the
-- class/edition and require an explicit, frozen field binding. A new round
-- cannot draw from an old one merely because the task id stayed the same.
create function public.practice_outputs_for(p_actor uuid,p_delivery uuid,p_release uuid,p_snapshot uuid default null)
returns table(id uuid,delivery_id uuid,task_id text,output_id text,version int,created_at timestamptz,
  digest text,body jsonb)
language sql stable security definer set search_path='' as $$
  select o.id,o.delivery_id,s.task_id,o.output_id,o.version,o.created_at,o.digest,
    case when p_snapshot=o.id then b.body end
  from public.visible_class_deliveries target
  join public.class_task_releases t on target.release_id=t.id
  join public.class_course_access a on a.student_id=target.student_id
    and (a.class_id,a.course_id,a.revision)=(t.class_id,t.course_id,t.draft_revision)
  join public.class_task_rounds tr on tr.round_id=t.round_id
  join public.class_task_releases s on (s.class_id,s.course_id,s.draft_revision)=(t.class_id,t.course_id,t.draft_revision)
  join public.class_task_rounds sr on sr.round_id=s.round_id and sr.ordinal=tr.ordinal
  join public.visible_class_deliveries source on source.release_id=s.id and source.student_id=target.student_id
  join private.practice_outputs o on o.delivery_id=source.id and o.release_id=s.id
  join private.practice_output_bodies b on b.delivery_id=o.delivery_id and b.digest=o.digest
  where target.id=p_delivery and target.student_id=p_actor and t.id=p_release
    and o.revoked_at is null and (p_snapshot is null or p_snapshot=o.id)
    and (source.id=target.id or exists(
      select from jsonb_array_elements(t.requirements#>'{outputContract,references}') ref
      where ref->>'taskId'=s.task_id and ref->>'outputId'=o.output_id))
  order by o.created_at desc,o.id
$$;

create function public.revoke_practice_output(p_actor uuid,p_delivery uuid,p_release uuid,p_snapshot uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update private.practice_outputs o set revoked_at=coalesce(o.revoked_at,clock_timestamp())
    from public.visible_class_deliveries d
    where d.id=p_delivery and d.student_id=p_actor and d.release_id=p_release
      and o.delivery_id=d.id and o.release_id=d.release_id and o.id=p_snapshot;
  if not found then raise insufficient_privilege; end if;
end $$;

revoke all on function public.save_practice_output(uuid,uuid,uuid,text,uuid,jsonb),
  public.practice_outputs_for(uuid,uuid,uuid,uuid),public.revoke_practice_output(uuid,uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.save_practice_output(uuid,uuid,uuid,text,uuid,jsonb),
  public.practice_outputs_for(uuid,uuid,uuid,uuid),public.revoke_practice_output(uuid,uuid,uuid,uuid)
  to service_role;
notify pgrst,'reload schema';
