create table public.execution_resource_spans (
  span_id uuid primary key, surface text not null check(surface in ('workflow','assistant')),
  execution_id uuid not null, owner_user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid, received_at timestamptz not null, started_at timestamptz not null, observed_at timestamptz not null,
  final boolean not null, complete boolean not null, result text not null,
  scope text not null check(scope in ('single_turn_process','single_claim_worker','shared_api_process','shared_worker_process')),
  cpu_us bigint not null check(cpu_us>=0), rss_start_bytes bigint not null, rss_peak_bytes bigint not null, rss_end_bytes bigint not null,
  host_cpu_busy_pct numeric, host_used_memory_peak_bytes bigint not null
);
create index execution_resource_lookup on public.execution_resource_spans(surface, execution_id);
create table public.workflow_resource_windows (
  run_id uuid primary key references public.workflow_live_runs(run_id) on delete cascade,
  started_at timestamptz not null, finished_at timestamptz, coverage text not null default 'pending',
  host_cpu_busy_pct numeric, host_used_memory_peak_bytes bigint
);
create index workflow_resource_pending on public.workflow_resource_windows(finished_at) where coverage='pending' and finished_at is not null;
create function public.capture_workflow_resource_window() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.workflow_resource_windows(run_id,started_at,finished_at)
    values(new.run_id,new.created_at,new.finished_at)
    on conflict(run_id) do update set finished_at=excluded.finished_at,coverage='pending';
  return new;
end $$;
revoke all on function public.capture_workflow_resource_window() from public,anon,authenticated;
create trigger workflow_resource_open after insert on public.workflow_live_runs for each row execute function public.capture_workflow_resource_window();
create trigger workflow_resource_close after update of finished_at on public.workflow_live_runs for each row
  when (new.finished_at is distinct from old.finished_at) execute function public.capture_workflow_resource_window();
alter table public.execution_resource_spans enable row level security;
alter table public.workflow_resource_windows enable row level security;
revoke all on public.execution_resource_spans,public.workflow_resource_windows from public,anon,authenticated;
grant select on public.execution_resource_spans,public.workflow_resource_windows to service_role;

-- Sum attempts once. Aggregate provider receipts independently of the number of execution spans.
create view public.execution_resource_usage with (security_invoker=true) as
with ids as (
  select surface,execution_id,owner_user_id from public.execution_resource_spans
  union select 'workflow',r.run_id,r.owner_user_id from public.workflow_live_runs r
), measured as (
  select surface,execution_id,owner_user_id,count(*) spans,bool_and(complete and final) full_measurement,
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
  t.requests,t.token_receipts,t.input_tokens,t.output_tokens,t.cache_read_tokens,t.cache_miss_tokens,t.cache_write_tokens,
  t.usd_estimated_or_reported,t.priced_requests,t.interrupted_requests,t.failed_requests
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
revoke all on public.execution_resource_usage from public,anon,authenticated;
grant select on public.execution_resource_usage to service_role;

do $$ begin
  if not exists(select from pg_roles where rolname='eduflow_resource_writer') then
    create role eduflow_resource_writer nologin;
  end if;
end $$;
grant usage on schema public to eduflow_resource_writer;
grant select,insert,update on public.execution_resource_spans to eduflow_resource_writer;
grant select,update(coverage,host_cpu_busy_pct,host_used_memory_peak_bytes) on public.workflow_resource_windows to eduflow_resource_writer;
create policy resource_writer_spans on public.execution_resource_spans to eduflow_resource_writer using(true) with check(true);
create policy resource_writer_windows on public.workflow_resource_windows to eduflow_resource_writer using(true) with check(true);
