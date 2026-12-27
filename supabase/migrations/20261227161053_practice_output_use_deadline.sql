set local lock_timeout='2s';

-- A deadline limits new use as an input, never ownership of an output, its
-- original receipt or its audit trail. No default term and no public setter.
alter table private.practice_outputs add column use_until timestamptz;
comment on column private.practice_outputs.use_until is
  'Exclusive deadline for new input bindings only. NULL leaves the existing grant unchanged.';

create function private.output_use_open(until_time timestamptz)
returns boolean language sql volatile set search_path='' as $$
  select until_time is null or pg_catalog.clock_timestamp() < until_time
$$;
revoke all on function private.output_use_open(timestamptz) from public,anon,authenticated,service_role;

-- A command may wait for a later source lock after validating its first
-- selection. Check all pinned sources again while all FOR SHARE locks hold.
create function private.recheck_output_uses(chosen jsonb)
returns void language plpgsql set search_path='' as $$
begin
  if exists (
    select from jsonb_each_text(chosen) item
    join private.practice_outputs o on o.id=item.value::uuid
    where not private.output_use_open(o.use_until)
  ) then
    raise exception 'practice_input_changed' using errcode='PT409';
  end if;
end $$;
revoke all on function private.recheck_output_uses(jsonb) from public,anon,authenticated,service_role;

-- Keep the existing scope, ordering, size limits, same-key early returns,
-- role checks and error handling. Self-supplied @input/ ports are inputs,
-- unlike declared outputs being viewed by their author in their own task.
do $upgrade$
declare edit record; original text;
begin
  for edit in select * from (values
    ('public.practice_input_candidates(uuid,text,text,uuid,uuid)'::regprocedure,
     'and s.scope=r.scope and o.revoked_at is null',
     'and s.scope=r.scope and o.revoked_at is null and private.output_use_open(o.use_until)'),
    ('public.practice_outputs_for(uuid,uuid,uuid,uuid)'::regprocedure,
     'and o.revoked_at is null and (p_snapshot is null or p_snapshot=o.id)',
     'and o.revoked_at is null and (p_snapshot is null or p_snapshot=o.id)
    and ((source.id=target.id and left(o.output_id,7)<>''@input/'') or private.output_use_open(o.use_until))'),
    ('public.save_linked_practice_output(uuid,uuid,uuid,text,uuid,jsonb,jsonb,jsonb)'::regprocedure,
     'end loop;
  return result;',
     'end loop;
  perform private.recheck_output_uses(p_sources);
  return result;'),
    ('public.submit_with_practice_outputs(uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure,
     'return receipt;
end',
     'perform private.recheck_output_uses(p_inputs);
  return receipt;
end'),
    ('private.pin_platform_inputs()'::regprocedure,
     'end loop;
  return new;',
     'end loop;
  perform private.recheck_output_uses(chosen);
  return new;')
  ) as edits(routine,needle,replacement) loop
    original:=pg_get_functiondef(edit.routine);
    if cardinality(string_to_array(original,edit.needle))<>2 then
      raise exception 'Unexpected output contract in %',edit.routine;
    end if;
    execute replace(original,edit.needle,edit.replacement);
  end loop;
end $upgrade$;

-- Lost reply after saving a derived output. The original owner may recover
-- only the exact saved ID, with no fetch or reuse of expired source values.
create function public.practice_output_receipt(
  p_actor uuid,p_delivery uuid,p_release uuid,p_output text,p_request uuid,
  p_body jsonb,p_sources jsonb
) returns uuid language sql stable security definer set search_path='' as $$
  select o.id
  from private.available_output_tasks t
  join private.practice_outputs o on (o.delivery_id,o.release_id)=(t.id,t.release_id)
  where (t.student_id,t.id,t.release_id)=(p_actor,p_delivery,p_release)
    and o.request_id=p_request and o.output_id=p_output and o.revoked_at is null
    and o.digest=encode(sha256(convert_to(p_body::text,'UTF8')),'hex')
    and p_sources=(select jsonb_object_agg(l.input,l.source_id)
                     from private.practice_output_links l where l.result_id=o.id)
$$;
revoke all on function public.practice_output_receipt(uuid,uuid,uuid,text,uuid,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.practice_output_receipt(uuid,uuid,uuid,text,uuid,jsonb,jsonb)
  to service_role;
notify pgrst,'reload schema';
