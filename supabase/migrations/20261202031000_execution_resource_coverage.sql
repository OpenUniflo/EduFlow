alter table public.execution_resource_spans add column executor_pid integer;
create or replace view public.execution_resource_usage with (security_invoker=true) as
with ids as (
  select surface,execution_id,owner_user_id from public.execution_resource_spans
  union select 'workflow',r.run_id,r.owner_user_id from public.workflow_live_runs r
), measured as (
  select surface,execution_id,owner_user_id,count(*) spans,array_agg(distinct executor_pid) filter(where executor_pid is not null) executor_pids,(array_agg(result order by observed_at desc,span_id))[1] last_result,bool_and(complete and final) full_measurement,
    bool_and(scope in ('single_turn_process','single_claim_worker')) exclusive,
    sum(cpu_us) filter(where scope in ('single_turn_process','single_claim_worker')) dedicated_cpu_us,
    max(rss_peak_bytes) filter(where scope in ('single_turn_process','single_claim_worker')) dedicated_peak,
    max(greatest(rss_peak_bytes-rss_start_bytes,0)) filter(where scope in ('single_turn_process','single_claim_worker')) dedicated_growth,
    sum(cpu_us) filter(where scope in ('shared_worker_process','shared_api_process')) shared_process_cpu_us,
    max(rss_peak_bytes) filter(where scope in ('shared_worker_process','shared_api_process')) shared_process_peak,
    min(received_at) first_start,max(observed_at) last_seen,
    sum(extract(epoch from observed_at-started_at)) execution_seconds,
    sum(host_cpu_busy_pct*extract(epoch from observed_at-started_at))/nullif(sum(extract(epoch from observed_at-started_at)) filter(where host_cpu_busy_pct is not null),0) host_busy,
    max(host_used_memory_peak_bytes) host_peak
  from public.execution_resource_spans group by surface,execution_id,owner_user_id
)
select i.surface,i.execution_id,i.owner_user_id,
  case when w.run_id is not null and r.started_at is null and r.status='cancelled' and m.spans is null then 'cancelled_before_claim'
    when m.spans is null then case when w.run_id is null then 'no_measurement' else 'awaiting_execution_or_measurement' end
    when not m.full_measurement then 'in_progress_or_partial'
    when m.exclusive then 'measured' else 'includes_shared_process' end as coverage,
  coalesce(m.spans,0) spans, coalesce(r.created_at,m.first_start) started_at,coalesce(r.finished_at,m.last_seen) observed_at,
  extract(epoch from coalesce(r.finished_at,m.last_seen)-coalesce(r.created_at,m.first_start)) wall_seconds,
  m.execution_seconds,
  case when w.run_id is not null and r.started_at is null and r.status='cancelled' and m.spans is null then 0 else m.dedicated_cpu_us end attributed_cpu_us,
  case when w.run_id is not null and r.started_at is null and r.status='cancelled' and m.spans is null then 0 else m.dedicated_peak end executor_peak_rss_bytes,
  m.dedicated_growth executor_peak_growth_bytes, m.shared_process_cpu_us,m.shared_process_peak shared_process_peak_rss_bytes,
  coalesce(w.host_cpu_busy_pct,m.host_busy) shared_host_cpu_busy_pct,coalesce(w.host_used_memory_peak_bytes,m.host_peak) shared_host_used_memory_peak_bytes,
  case when w.coverage='sampled' then 'whole_run' when m.host_peak is not null then 'execution_spans' else w.coverage end host_window,
  t.requests,t.token_receipts,case when t.requests=0 and (m.full_measurement or (w.run_id is not null and r.status='cancelled' and r.started_at is null)) then 0 else t.input_tokens end input_tokens,case when t.requests=0 and (m.full_measurement or (w.run_id is not null and r.status='cancelled' and r.started_at is null)) then 0 else t.output_tokens end output_tokens,case when t.requests=0 and (m.full_measurement or (w.run_id is not null and r.status='cancelled' and r.started_at is null)) then 0 else t.cache_read_tokens end cache_read_tokens,case when t.requests=0 and (m.full_measurement or (w.run_id is not null and r.status='cancelled' and r.started_at is null)) then 0 else t.cache_miss_tokens end cache_miss_tokens,case when t.requests=0 and (m.full_measurement or (w.run_id is not null and r.status='cancelled' and r.started_at is null)) then 0 else t.cache_write_tokens end cache_write_tokens,
  t.usd_estimated_or_reported,t.priced_requests,t.interrupted_requests,t.failed_requests,coalesce(r.status,m.last_result) execution_status,m.executor_pids,
  case when t.requests=0 and (m.full_measurement or (w.run_id is not null and r.status='cancelled' and r.started_at is null)) then 'no_model_calls' when t.requests=0 then 'unobserved_or_pending' when t.requests=t.token_receipts then 'complete' else 'incomplete_receipts' end token_coverage
from ids i left join measured m using(surface,execution_id,owner_user_id)
left join public.workflow_live_runs r on i.surface='workflow' and r.run_id=i.execution_id and r.owner_user_id=i.owner_user_id
left join public.workflow_resource_windows w on w.run_id=r.run_id
left join lateral (
  select count(*) requests,count(*)filter(where input_tokens is not null and output_tokens is not null) token_receipts,
    sum(input_tokens) input_tokens,sum(output_tokens) output_tokens,sum(cache_read_tokens) cache_read_tokens,
    sum(cache_miss_tokens) cache_miss_tokens,sum(cache_write_tokens) cache_write_tokens,
    sum(cost_amount)filter(where cost_currency='USD') usd_estimated_or_reported,count(cost_amount) priced_requests,
    count(*)filter(where status='interrupted') interrupted_requests,count(*)filter(where status='failed') failed_requests
  from public.model_request_usage t where t.surface=i.surface and t.owner_user_id=i.owner_user_id and
   ((i.surface='assistant' and t.turn_id=i.execution_id::text) or (i.surface='workflow' and t.run_id=i.execution_id))
) t on true;
