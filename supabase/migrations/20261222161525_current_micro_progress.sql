-- Return only completion gaps for an already-authorized list of Learn paths.
-- No proof, interaction content or other user's history is exposed to the client.
create function public.micro_progress_gaps(p_student uuid, p_paths text[])
returns jsonb language sql stable security definer set search_path='' as $$
  with units as (
    select p.id path_id,u.id unit_id,u.position,u.required,
      coalesce(jsonb_agg(s.id order by s.position,s.id) filter(where ok.done),'[]'::jsonb) valid_ids,
      (array_agg(s.id order by s.position,s.id) filter(where ok.done is null))[1] missing,
      count(s.id)=0 or count(ok.done)<count(s.id) incomplete
    from public.micro_learning_paths p
    join public.user_micro_path_progress g on g.path_id=p.id and g.user_id=p_student
    left join public.micro_units u on u.path_id=p.id
    left join public.user_micro_unit_progress x on x.unit_id=u.id and x.path_id=p.id and x.user_id=p_student
    left join public.micro_steps s on s.unit_id=u.id
    left join lateral (
      select true done from private.micro_progress_review r
      where (r.user_id,r.path_id,r.unit_id,r.step_id)=(p_student,p.id,u.id,s.id)
        and x.completed_step_ids ? s.id and r.decision in ('exact','compatible') limit 1
    ) ok on true
    where p.id=any(p_paths) and p.mode='learn' and p.status='published'
    group by p.id,u.id,u.position,u.required
  )
  select coalesce(jsonb_agg(to_jsonb(units) order by path_id,position,unit_id),'[]'::jsonb)
  from units where incomplete
$$;
revoke all on function public.micro_progress_gaps(uuid,text[]) from public,anon,authenticated;
grant execute on function public.micro_progress_gaps(uuid,text[]) to service_role;

-- Reconcile mutable cursors under the same locks used by completion. Evidence,
-- attempts and historical decisions are immutable. Reads never trigger writes.
create function private.refresh_micro_cursors(p_student uuid,p_path text)
returns void language plpgsql security definer set search_path='' as $$
declare gap record; reopened boolean:=false;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_student::text || ':' || p_path,0));
  for gap in select * from jsonb_to_recordset(public.micro_progress_gaps(p_student,array[p_path]))
    as x(unit_id text,required boolean,valid_ids jsonb,missing text)
  loop
    update public.user_micro_unit_progress set completed_step_ids=gap.valid_ids,completed_at=null,
      status='in_progress',current_step_id=gap.missing,updated_at=now()
      where user_id=p_student and path_id=p_path and unit_id=gap.unit_id
        and (status='completed' or completed_step_ids is distinct from gap.valid_ids);
    if not reopened and coalesce(gap.required,true) then
      update public.user_micro_path_progress set completed_at=null,status='in_progress',
        current_unit_id=gap.unit_id,current_step_id=gap.missing,updated_at=now()
        where user_id=p_student and path_id=p_path and status='completed';
      reopened:=true;
    end if;
  end loop;
end $$;
revoke all on function private.refresh_micro_cursors(uuid,text) from public,anon,authenticated,service_role;

do $patch$
declare
  original text:=pg_get_functiondef('public.record_micro_step_attempt_v2(uuid,text,text,text,text,text,jsonb,boolean,text,text,integer,uuid,jsonb,text[],uuid)'::regprocedure);
  marker text:='select * into previous from micro_step_attempts where user_id=p_user_id and idempotency_key=p_key;';
begin
  if strpos(original,marker)=0 then raise exception 'Micro attempt function changed'; end if;
  execute replace(original,marker,'if p.mode=''learn'' then perform private.refresh_micro_cursors(p_user_id,p_path_id); end if; '||marker);
end $patch$;
notify pgrst,'reload schema';
