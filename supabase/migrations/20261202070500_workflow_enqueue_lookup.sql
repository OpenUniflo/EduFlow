create index workflow_live_runs_queued_owner_idx on public.workflow_live_runs (owner_user_id) where status='queued';

CREATE OR REPLACE FUNCTION public.workflow_v2_enqueue(p_owner uuid, p_workflow text, p_revision integer, p_input jsonb, p_environment text, p_environment_revision text, p_registry jsonb, p_semantic text, p_fingerprint text, p_request_hash text, p_key text, p_launch jsonb DEFAULT NULL::jsonb, p_variable_environment uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare previous public.workflow_idempotency; run uuid; msg bigint; hash text; previous_status text;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 select * into previous from public.workflow_idempotency where owner_user_id=p_owner and key=p_key and expires_at>now();
 if found then
  if previous.request_hash<>p_request_hash then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
  select status into previous_status from public.workflow_live_runs where run_id=previous.run_id;
  return jsonb_build_object('runId',previous.run_id,'revision',previous.revision,'status',coalesce(previous_status,'expired'),'historyExpired',not found);
 end if;
 select r.definition_hash into hash from public.workflow_v2_definitions d
 left join public.workflow_revisions r on r.owner_user_id=d.owner_user_id and r.workflow_id=d.workflow_id and r.revision=p_revision
 where d.owner_user_id=p_owner and d.workflow_id=p_workflow and not d.archived;
 if not found then raise exception 'WORKFLOW_ARCHIVED'; end if;
 if hash is null then raise exception 'NOT_FOUND'; end if;
 if p_variable_environment is not null and not exists(select from public.workflow_variable_environments where id=p_variable_environment and owner_user_id=p_owner) then raise exception 'INVALID_VARIABLE_ENVIRONMENT'; end if;
 if exists(select 1 from public.workflow_live_runs
           where owner_user_id=p_owner and status='queued' offset 4) then raise exception 'RUN_QUOTA_EXCEEDED'; end if;
 insert into public.workflow_live_runs(owner_user_id,workflow_id,revision,status,definition_hash,semantic_hash,compile_fingerprint,environment_ref,environment_revision,input,registry_snapshot,launch_context,variable_environment_id,evaluation_snapshot)
 values(p_owner,p_workflow,p_revision,'queued',hash,p_semantic,p_fingerprint,p_environment,p_environment_revision,p_input,p_registry,p_launch,p_variable_environment,workflow_private.evaluation_snapshot(p_owner,p_workflow)) returning run_id into run;
 msg:=pgmq.send('workflow_v2',jsonb_build_object('runId',run));
 insert into public.workflow_run_jobs(run_id,queue_msg_id) values(run,msg);
 insert into public.workflow_idempotency values(p_owner,p_key,p_request_hash,run,p_workflow,p_revision,now()+interval '24 hours') on conflict(owner_user_id,key) do update set request_hash=p_request_hash,run_id=run,workflow_id=p_workflow,revision=p_revision,expires_at=now()+interval '24 hours';
 perform workflow_private.event(run,'run.queued','{}');
 return jsonb_build_object('runId',run,'revision',p_revision,'status','queued','eventsCursor',0);
end $function$;
