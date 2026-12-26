-- Cross-task round numbers are independent. The authoring transaction
-- records the exact deliveries which can provide teaching facts for each
-- newly issued task. No old delivery is changed or given a new grant.
create table private.class_practice_issues (
  delivery_id uuid not null references public.class_task_deliveries(id) on delete cascade,
  release_id uuid not null references public.class_task_releases(id) on delete cascade,
  opening xid8,
  peers jsonb,
  primary key(delivery_id,release_id),
  check ((opening is null)=(peers is not null))
);
alter table private.class_practice_issues enable row level security;
revoke all on private.class_practice_issues from public,anon,authenticated,service_role;

-- A started delivery retains its release. Record only actual inserts or
-- release changes, not an idempotent reissue or a change of learner status.
create function private.open_class_practice_issue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or old.release_id is distinct from new.release_id then
    -- Remember a displaced pre-upgrade delivery without fabricating bindings.
    if tg_op='UPDATE' then
      insert into private.class_practice_issues(delivery_id,release_id,peers)
        values(old.id,old.release_id,'{}') on conflict do nothing;
    end if;
    insert into private.class_practice_issues(delivery_id,release_id,opening)
      values(new.id,new.release_id,pg_current_xact_id()) on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function private.open_class_practice_issue() from public,anon,authenticated,service_role;
create trigger open_class_practice_issue after insert or update of release_id on public.class_task_deliveries
  for each row execute function private.open_class_practice_issue();

-- Finalize each learner's new rows before returning from the common
-- publication command. The draft and roster are still locked. The xid
-- identifies this transaction's inserts, never a prior teaching round.
create function private.bind_class_practice_issue(p_student uuid,p_class uuid,p_course text,p_revision integer)
returns void language plpgsql set search_path='' as $$
declare
  pending uuid[];
  selected jsonb;
  additions jsonb;
begin
  select array_agg(d.id) into pending
    from public.class_task_deliveries d
    join private.class_practice_issues i on (i.delivery_id,i.release_id)=(d.id,d.release_id)
    join public.class_task_releases r on (r.id,r.round_id)=(d.release_id,d.round_id)
    where i.opening=pg_current_xact_id() and d.student_id=p_student
      and (r.class_id,r.course_id,r.draft_revision)=(p_class,p_course,p_revision);
  if pending is null then return; end if;
  -- Prefer this publication's actual delivery. Otherwise pin the current
  -- issued round of this source task. Never pair the ordinals of two tasks.
  with choices as (
    select d.id,d.release_id,r.task_id,d.id=any(pending) fresh,
      dense_rank() over (partition by r.task_id order by (d.id=any(pending)) desc,
        case when not d.id=any(pending) then rd.ordinal end desc) priority
    from public.class_task_deliveries d
    join public.class_task_releases r on (r.id,r.round_id)=(d.release_id,d.round_id)
    join public.class_task_rounds rd on (rd.class_id,rd.course_id,rd.task_id,rd.round_id)
      =(r.class_id,r.course_id,r.task_id,r.round_id)
    where d.student_id=p_student
      and (r.class_id,r.course_id,r.draft_revision)=(p_class,p_course,p_revision)
  ), received as (
    -- A release to classmates is not evidence that this learner received it.
    select d.id,d.release_id from public.class_task_deliveries d where d.student_id=p_student
    union
    select i.delivery_id,i.release_id from private.class_practice_issues i
      join public.class_task_deliveries d on d.id=i.delivery_id where d.student_id=p_student
  ), candidates as (
    select task_id,jsonb_build_array(id,release_id) pair,
      fresh and not exists(select from received own join public.class_task_releases other on other.id=own.release_id
         where (other.class_id,other.course_id,other.draft_revision,other.task_id)
           =(p_class,p_course,p_revision,c.task_id) and (own.id,own.release_id)<>(c.id,c.release_id)) first_issue
    from choices c where priority=1
      and not exists(select from choices rival where rival.task_id=c.task_id and rival.priority=1 and rival.id<>c.id)
  )
  select jsonb_object_agg(task_id,pair),jsonb_object_agg(task_id,pair) filter(where first_issue)
    into selected,additions from candidates;
  if exists(select from unnest(pending) issued where not exists(
      select from jsonb_each(selected) where (value->>0)::uuid=issued))
    then raise serialization_failure; end if;

  -- Only the first real delivery of a previously unissued task may fill a
  -- missing slot. Existing bindings win, even when their source is revoked.
  if additions is not null then
    update private.class_practice_issues i set peers=additions||i.peers
      from public.class_task_deliveries d join public.class_task_releases r
        on (r.id,r.round_id)=(d.release_id,d.round_id)
      where (i.delivery_id,i.release_id)=(d.id,d.release_id) and i.peers is not null
        and d.student_id=p_student
        and (r.class_id,r.course_id,r.draft_revision)=(p_class,p_course,p_revision)
        and not (i.peers ?& array(select jsonb_object_keys(additions)));
  end if;
  update private.class_practice_issues i set peers=selected,opening=null
    where i.opening=pg_current_xact_id() and i.delivery_id=any(pending)
      and exists(select from public.class_task_deliveries d where d.id=i.delivery_id and d.release_id=i.release_id);
  return;
end $$;
revoke all on function private.bind_class_practice_issue(uuid,uuid,text,integer) from public,anon,authenticated,service_role;

create function public.finish_class_practice_issues(p_actor uuid,p_class uuid,p_course text,p_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare learner uuid;
begin
  if not exists(select from public.teaching_classes c where c.id=p_class and c.teacher_id=p_actor)
    then raise insufficient_privilege; end if;
  for learner in
    select distinct d.student_id
      from private.class_practice_issues i
      join public.class_task_deliveries d on (d.id,d.release_id)=(i.delivery_id,i.release_id)
      join public.class_task_releases r on (r.id,r.round_id)=(d.release_id,d.round_id)
      join public.teaching_class_members m on (m.class_id,m.student_id)=(r.class_id,d.student_id)
      where i.opening=pg_current_xact_id() and (r.class_id,r.course_id,r.draft_revision)=(p_class,p_course,p_revision)
      order by d.student_id
  loop
    perform private.bind_class_practice_issue(learner,p_class,p_course,p_revision);
  end loop;
end $$;
revoke all on function public.finish_class_practice_issues from public,anon,authenticated;
grant execute on function public.finish_class_practice_issues to service_role;

do $install$
declare
  original text:=pg_get_functiondef('public.publish_class_tasks(uuid,uuid,text,integer,jsonb,jsonb,text,uuid[],uuid)'::regprocedure);
  anchor text:=E' end loop;\nend';
begin
  if array_length(string_to_array(original,anchor),1)<>2 then raise exception 'Unexpected class publication command'; end if;
  execute replace(original,anchor,$finish$ end loop;
 perform public.finish_class_practice_issues(p_actor,p_class,p_course,p_revision);
end$finish$);
end $install$;

-- The existing service-only view performs the original membership, archive
-- and edition grant checks. Each source still has to be present in the same
-- authorized result at evaluation time. No browser role gains table access.
create function private.class_practice_peers(p_actor uuid,p_delivery uuid,p_release uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(i.peers,'{}') from private.class_practice_issues i join public.class_task_deliveries d
    on (d.id,d.release_id)=(i.delivery_id,i.release_id)
    where (d.student_id,d.id,d.release_id)=(p_actor,p_delivery,p_release)
$$;
revoke all on function private.class_practice_peers(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.class_practice_peers(uuid,uuid,uuid) to service_role;
create or replace view public.visible_class_deliveries with(security_invoker=true) as
select d.*,private.class_practice_peers(d.student_id,d.id,d.release_id) as issue_peers
from public.class_task_deliveries d
join public.class_task_releases r on r.id=d.release_id and r.round_id=d.round_id
join public.courses c on c.id=r.course_id and c.lifecycle<>'archived'
join public.teaching_class_members m on m.class_id=r.class_id and m.student_id=d.student_id
where not exists(select from public.class_course_publications p
  where (p.class_id,p.course_id,p.revision)=(r.class_id,r.course_id,r.draft_revision))
or exists(select from public.class_course_access a where a.student_id=d.student_id and
  (a.class_id,a.course_id,a.revision)=(r.class_id,r.course_id,r.draft_revision));

-- Existing service commands supply the authorized view they just evaluated,
-- never a learner assertion. Re-read both ends at the actual write point.
-- Serialize with review and withdrawal without waiting in reverse lock order.
create function public.require_class_issue(p_actor uuid,p_delivery uuid,p_release uuid,p_issue jsonb,p_replay boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  target public.class_task_releases;
  grant_id uuid;
  snapshot jsonb;
  peers jsonb;
  direct text[];
  targets text[];
  accepted text[];
  needed text[];
  source_id text;
  expected jsonb;
  source public.class_task_deliveries;
  receipt public.class_task_submissions;
begin
  select r.* into target from public.class_task_deliveries d
    join public.class_task_releases r on (r.id,r.round_id)=(d.release_id,d.round_id)
    join public.teaching_class_members m on (m.class_id,m.student_id)=(r.class_id,d.student_id)
    join public.courses c on c.id=r.course_id and c.lifecycle<>'archived'
    where (d.id,d.student_id,d.release_id)=(p_delivery,p_actor,p_release)
    for update of d for share of r,m,c nowait;
  if not found then raise insufficient_privilege; end if;
  select a.id into grant_id from public.class_course_access a
    where (a.class_id,a.course_id,a.revision,a.student_id)
      =(target.class_id,target.course_id,target.draft_revision,p_actor) for key share nowait;
  if grant_id is null and exists(select from public.class_course_publications p
      where (p.class_id,p.course_id,p.revision)=(target.class_id,target.course_id,target.draft_revision))
    then raise insufficient_privilege; end if;
  if p_replay then return; end if;
  if p_issue ? 'access' and p_issue->>'access' is distinct from grant_id::text
    then raise exception 'class_issue_changed' using errcode='PT409'; end if;

  select e.course_map into strict snapshot from public.class_course_editions e
    where (e.course_id,e.revision)=(target.course_id,target.draft_revision) for share nowait;
  direct:=array(select jsonb_array_elements_text(target.requirements->'prerequisites'));
  -- Only consult tasks on the actual teaching path. A named pass doesn't
  -- require the parent point's own prerequisites. Outputs never add one.
  with recursive starts as (
    select nd->>'id' id from jsonb_array_elements(snapshot->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd,jsonb_array_elements(nd->'tasks') t
      where t->>'id'=target.task_id
  ), reachable(id) as (
    select id from starts
    union
    select edge->>'source' from reachable r,jsonb_array_elements(snapshot->'relations') edge
      where edge->>'target'=r.id and edge->>'strength'='hard'
        and coalesce(edge#>>'{condition,kind}','completed')='completed'
  )
  select array(select id from reachable),array(select distinct edge#>>'{condition,taskId}'
    from reachable r,jsonb_array_elements(snapshot->'relations') edge
    where edge->>'target'=r.id and edge->>'strength'='hard' and edge#>>'{condition,kind}'='accepted')
    into targets,accepted;
  accepted:=accepted||direct;
  needed:=array(select distinct t->>'id' from jsonb_array_elements(snapshot->'chapters') ch,
      jsonb_array_elements(ch->'nodes') nd,jsonb_array_elements(nd->'tasks') t
    where nd->>'id'=any(targets) and t->'required'='true'
      and not exists(select from jsonb_array_elements(nd->'tasks') self where self->>'id'=target.task_id));
  needed:=needed||accepted;
  if p_issue is null and cardinality(needed)=0 then return; end if;
  if jsonb_typeof(p_issue->'tasks') is distinct from 'object'
    then raise exception 'class_issue_changed' using errcode='PT409'; end if;
  if grant_id is not null and exists(select from public.class_external_blocks(p_actor) x
      where x.access_id=grant_id and x.node_id=any(targets))
    then raise exception 'class_issue_changed' using errcode='PT409'; end if;

  select i.peers into peers from private.class_practice_issues i
    where (i.delivery_id,i.release_id)=(p_delivery,p_release) for share nowait;
  for source_id in select distinct v from unnest(needed||target.task_id) v order by v loop
    expected:=p_issue#>array['tasks',source_id];
    if jsonb_typeof(expected) is distinct from 'array' or jsonb_array_length(expected)<>5
      then raise exception 'class_issue_changed' using errcode='PT409'; end if;
    select d.* into source from public.class_task_deliveries d
      join public.class_task_releases r on (r.id,r.round_id)=(d.release_id,d.round_id)
      where (r.class_id,r.course_id,r.draft_revision,r.task_id,d.student_id)
        =(target.class_id,target.course_id,target.draft_revision,source_id,p_actor)
        and d.id::text=expected->>0 and d.release_id::text=expected->>1
      for share of d,r nowait;
    if not found or (source_id=target.task_id and source.id<>p_delivery)
      then raise exception 'class_issue_changed' using errcode='PT409'; end if;
    if peers is not null then
      if peers->source_id is distinct from jsonb_build_array(source.id,source.release_id)
        then raise exception 'class_issue_changed' using errcode='PT409'; end if;
    elsif source_id<>target.task_id and exists(
      select from public.class_task_deliveries d
        join public.class_task_releases r on (r.id,r.round_id)=(d.release_id,d.round_id)
        where (r.class_id,r.course_id,r.draft_revision,r.task_id,d.student_id)
          =(target.class_id,target.course_id,target.draft_revision,source_id,p_actor)
          and (d.id<>source.id or exists(select from private.class_practice_issues i
            where (i.delivery_id,i.release_id)=(source.id,source.release_id))))
      then raise exception 'class_issue_changed' using errcode='PT409'; end if;

    select s.* into receipt from public.class_task_submissions s
      where s.delivery_id=source.id and s.withdrawn_at is null
      order by s.created_at desc,s.id desc limit 1 for share nowait;
    if receipt.id::text is distinct from expected->>2 or receipt.status is distinct from expected->>3
       or receipt.reviewed_at is distinct from (expected->>4)::timestamptz
       or (source_id=any(accepted) and (receipt.status is distinct from 'accepted' or receipt.reviewed_at is null))
      then raise exception 'class_issue_changed' using errcode='PT409'; end if;
  end loop;
exception when lock_not_available then
  raise exception 'class_issue_changed' using errcode='PT409';
end $$;
revoke all on function public.require_class_issue from public,anon,authenticated;
grant execute on function public.require_class_issue to service_role;

-- Preserve the owner, execution mode, validation and replay comparisons of
-- each existing command. Only real writes recheck prerequisites. A matching
-- replay still requires access, even when its old teaching gate has closed.
do $install$
declare
  proc regprocedure;
  head text;
  original text;
  checked text;
  sig text;
  verify text:='perform public.require_class_issue(p_actor,p_delivery,p_release,p_issue,false);';
  recover text:='perform public.require_class_issue(p_actor,p_delivery,p_release,p_issue,true);';
begin
  for proc in select unnest(array[
    'public.start_class_delivery(uuid,uuid,uuid)'::regprocedure,
    'public.submit_class_artifact(uuid,uuid,uuid,uuid,jsonb)'::regprocedure,
    'public.submit_with_practice_outputs(uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure,
    'public.save_practice_output(uuid,uuid,uuid,text,uuid,jsonb)'::regprocedure,
    'public.save_linked_practice_output(uuid,uuid,uuid,text,uuid,jsonb,jsonb)'::regprocedure
  ]) loop
    select p.proname,pg_get_functiondef(p.oid),pg_get_function_identity_arguments(p.oid)
      into strict head,original,sig from pg_proc p where p.oid=proc;
    if head='start_class_delivery' then
      checked:=replace(original,' update public.class_task_deliveries d set started_at=',
        ' '||verify||E'\n update public.class_task_deliveries d set started_at=');
    elsif head='submit_class_artifact' then
      checked:=replace(original,'if found then return existing; end if;',
        'if found then '||recover||' return existing; end if;');
      if checked=original then raise exception 'Missing class submit replay'; end if;
      original:=checked;
      checked:=replace(original,'  insert into public.class_task_submissions(',
        '  '||verify||E'\n  insert into public.class_task_submissions(');
    elsif head='submit_with_practice_outputs' then
      checked:=replace(original,'    return receipt;','    '||recover||' return receipt;');
      if checked=original then raise exception 'Missing linked submit replay'; end if;
      original:=checked;
      checked:=replace(original,'receipt:=public.submit_class_artifact(p_actor,p_delivery,p_release,p_request,p_artifact);',
        'receipt:=public.submit_class_artifact(p_actor,p_delivery,p_release,p_request,p_artifact,p_issue);');
    elsif head='save_practice_output' then
      -- lock_output_task already authorizes the original owner on replay.
      checked:=replace(original,'  insert into private.practice_output_bodies(',
        '  if not task.platform then '||verify||E' end if;\n  insert into private.practice_output_bodies(');
    elsif head='save_linked_practice_output' then
      checked:=replace(original,'result:=public.save_practice_output(p_actor,p_delivery,p_release,p_output,p_request,p_body);',
        'result:=public.save_practice_output(p_actor,p_delivery,p_release,p_output,p_request,p_body,p_issue);');
    end if;
    if checked=original or strpos(checked,'('||sig||')')=0 then raise exception 'Unexpected practice writer %',head; end if;
    execute format('drop function %s',proc);
    execute replace(checked,'('||sig||')','('||sig||', p_issue jsonb DEFAULT NULL::jsonb)');
    execute format('revoke all on function public.%I from public,anon,authenticated',head);
    execute format('grant execute on function public.%I to service_role',head);
  end loop;
end $install$;
notify pgrst,'reload schema';
