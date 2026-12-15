-- Preserve the thread, run, job lock order and hold all three until the transaction ends.
CREATE OR REPLACE FUNCTION workflow_private.check_lease(p_run uuid, p_token bigint, p_extend boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
declare
    guard_thread record;
    guard_run record;
    guard_job record;
    max_ms integer;
begin
    select t.current_run_id, t.compute_ms into guard_thread
      from public.workflow_execution_threads t
      join public.workflow_live_runs r using (thread_id)
     where r.run_id = p_run for update of t;
    select r.status, r.started_at, r.budget_updated_at, r.cancel_requested_at,
           (select v.definition->'policy'->>'timeoutMs' from public.workflow_revisions v
            where v.owner_user_id = r.owner_user_id and v.workflow_id = r.workflow_id and v.revision = r.revision) as timeout_ms into guard_run
      from public.workflow_live_runs r where r.run_id = p_run for update;
    select j.fencing_token, j.lease_until into guard_job
      from public.workflow_run_jobs j where j.run_id = p_run for update;
    if guard_run.status is distinct from 'running'
       or guard_job.fencing_token is distinct from p_token
       or guard_job.lease_until < now()
       or guard_thread.current_run_id is distinct from p_run then
        raise exception 'LEASE_LOST';
    end if;
    max_ms := guard_run.timeout_ms::integer;
    if guard_thread.compute_ms + greatest(0, extract(epoch from
       (clock_timestamp() - coalesce(guard_run.budget_updated_at, guard_run.started_at, clock_timestamp()))) * 1000) > max_ms then
        raise exception 'RUN_TIMEOUT';
    end if;
    if p_extend then
        update public.workflow_run_jobs set lease_until = now() + interval '30 seconds', heartbeat_at = now() where run_id = p_run;
    end if;
    return jsonb_build_object('cancelled', guard_run.cancel_requested_at is not null, 'startedAt', guard_run.started_at);
end
$fn$;
