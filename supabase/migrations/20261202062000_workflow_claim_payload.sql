CREATE OR REPLACE FUNCTION workflow_private.claim(p_worker text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare message record; r public.workflow_live_runs; j public.workflow_run_jobs; t public.workflow_execution_threads; begin
 for message in select * from pgmq.read('workflow_v2',30,1) loop
  select * into r from public.workflow_live_runs where run_id=(message.message->>'runId')::uuid;
  if not found or r.status<>'queued' then perform pgmq.delete('workflow_v2',message.msg_id); continue; end if;
  perform pg_advisory_xact_lock(hashtextextended(r.owner_user_id::text,0));
  select * into t from public.workflow_execution_threads where thread_id=r.thread_id for update;
  select l.* into r from public.workflow_live_runs l where l.run_id=r.run_id for update;
  if r.status<>'queued' then perform pgmq.delete('workflow_v2',message.msg_id); continue; end if;
  if (select count(*) from public.workflow_live_runs where owner_user_id=r.owner_user_id and status='running')>=2 then continue; end if;
  update public.workflow_run_jobs set fencing_token=fencing_token+1,worker_id=p_worker,lease_until=now()+interval '30 seconds',heartbeat_at=now() where run_id=r.run_id returning * into j;
  update public.workflow_live_runs set status='running',started_at=clock_timestamp(),budget_updated_at=clock_timestamp(),raw_state=t.state,state_version=t.state_version where run_id=r.run_id returning * into r;
  perform workflow_private.event(r.run_id,'run.started',jsonb_build_object('threadId',t.thread_id));
  -- The worker payload omits these fields. Discard their local copies
  -- before converting the rows, so PostgreSQL need not expand their JSON.
  if r.launch_context is not null then
   r.launch_context := null;
  end if;
  if t.thread_id is not null then
   t.launch_context := null;
   t.snapshot := null;
  end if;
  return jsonb_build_object('run',to_jsonb(r)-'launch_context','thread',to_jsonb(t)-'launch_context'-'snapshot',
   'definition',(select definition from public.workflow_revisions where owner_user_id=r.owner_user_id and workflow_id=r.workflow_id and revision=r.revision),'token',j.fencing_token);
 end loop;
 return null;
end $function$;

CREATE OR REPLACE FUNCTION workflow_private.claim_run(p_run uuid, p_worker text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.workflow_live_runs; j public.workflow_run_jobs; t public.workflow_execution_threads; begin
 if p_worker is null or length(p_worker)=0 then raise exception 'INVALID_WORKER'; end if;
 select * into r from public.workflow_live_runs where run_id=p_run for update;
 if not found then return null; end if;
 if r.status in ('success','failed','cancelled','continued') then
  return jsonb_build_object('kind','terminal','status',r.status);
 end if;
 if r.status='running' then
  select * into j from public.workflow_run_jobs where run_id=p_run for update;
  if found and j.lease_until is not null and j.lease_until>=now() then
   return jsonb_build_object('kind','running');
  end if;
  perform workflow_private.seal_run(p_run,'WORKER_LOST','closed','infrastructure','unknown',false);
  return jsonb_build_object('kind','sealed');
 end if;
 if r.thread_id is null then return jsonb_build_object('kind','unsupported','status',r.status); end if;
 if r.status='waiting' then
  select * into t from public.workflow_execution_threads where thread_id=r.thread_id for update;
  if not found then return jsonb_build_object('kind','unsupported','status',r.status); end if;
  if t.status='waiting' and t.wait_expires_at is not null and t.wait_expires_at<=now() then
   perform workflow_private.seal_run(p_run,'WAIT_EXPIRED','expired','policy','none',false);
   return jsonb_build_object('kind','expired');
  end if;
  return jsonb_build_object('kind','waiting','waitExpiresAt',t.wait_expires_at);
 end if;
 if r.status<>'queued' then return jsonb_build_object('kind','unsupported','status',r.status); end if;
 perform pg_advisory_xact_lock(hashtextextended(r.owner_user_id::text,0));
 select * into r from public.workflow_live_runs where run_id=p_run for update;
 if r.status in ('success','failed','cancelled','continued') then
  return jsonb_build_object('kind','terminal','status',r.status);
 end if;
 if r.status<>'queued' then return jsonb_build_object('kind','running'); end if;
 if (select count(*) from public.workflow_live_runs where owner_user_id=r.owner_user_id and status='running')>=2 then
  return jsonb_build_object('kind','busy');
 end if;
 select * into t from public.workflow_execution_threads where thread_id=r.thread_id for update;
 if not found then raise exception 'THREAD_MISSING'; end if;
 update public.workflow_run_jobs set fencing_token=fencing_token+1,worker_id=p_worker,
  lease_until=now()+interval '30 seconds',heartbeat_at=now()
  where run_id=r.run_id returning * into j;
 update public.workflow_live_runs set status='running',started_at=clock_timestamp(),
  budget_updated_at=clock_timestamp(),raw_state=t.state,state_version=t.state_version
  where run_id=r.run_id returning * into r;
 perform workflow_private.event(r.run_id,'run.started',jsonb_build_object('threadId',t.thread_id));
 -- The worker payload omits these fields. Discard their local copies
  -- before converting the rows, so PostgreSQL need not expand their JSON.
  if r.launch_context is not null then
   r.launch_context := null;
  end if;
  if t.thread_id is not null then
   t.launch_context := null;
   t.snapshot := null;
  end if;
  return jsonb_build_object('kind','claimed','run',to_jsonb(r)-'launch_context',
  'thread',to_jsonb(t)-'launch_context'-'snapshot',
  'definition',(select definition from public.workflow_revisions
   where owner_user_id=r.owner_user_id and workflow_id=r.workflow_id and revision=r.revision),
  'token',j.fencing_token);
end $function$;
