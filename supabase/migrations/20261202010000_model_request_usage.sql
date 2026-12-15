-- Provider receipts contain no chat text, prompts, tool payloads or credentials.
-- Keep the run reference after bounded workflow history is pruned.
create table public.model_request_usage (
  request_id uuid primary key default gen_random_uuid(),
  surface text not null check (surface in ('assistant', 'workflow')),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid,
  turn_id text,
  run_id uuid,
  node_id text,
  provider text not null,
  model text not null,
  provider_request_id text,
  status text not null default 'started' check (status in ('started', 'succeeded', 'failed', 'interrupted')),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  cache_read_tokens bigint check (cache_read_tokens >= 0),
  cache_miss_tokens bigint check (cache_miss_tokens >= 0),
  cache_write_tokens bigint check (cache_write_tokens >= 0),
  cost_amount numeric check (cost_amount >= 0),
  cost_currency text check (cost_currency ~ '^[A-Z]{3}$'),
  cost_source text check (cost_source in ('provider','published_rate')),
  price_version text,
  error_code text,
  check ((status = 'started') = (finished_at is null)),
  check ((cost_amount is null) = (cost_currency is null) and (cost_amount is null) = (cost_source is null))
);
create index model_request_usage_turn on public.model_request_usage(owner_user_id, session_id, turn_id) where surface = 'assistant';
create index model_request_usage_run on public.model_request_usage(run_id, node_id) where run_id is not null;
alter table public.model_request_usage enable row level security;
revoke all on public.model_request_usage from public, anon, authenticated, workflow_worker;
grant select, insert, update on public.model_request_usage to service_role;

-- Preserve provider-supplied monetary receipts verbatim. Otherwise attach the
-- tariff used at completion to the row. Applying a later tariff must never
-- silently re-price an old request. Other providers have unknown prices.
create function workflow_private.price_model_request() returns trigger
language plpgsql set search_path = '' as $$
declare
  utc_start timestamp := new.started_at at time zone 'UTC';
  hit bigint := new.cache_read_tokens;
  miss bigint := new.cache_miss_tokens;
  multiplier numeric := 1;
  peak_window boolean;
begin
  if new.status = 'started' or new.cost_source = 'provider' then return new; end if;
  if new.provider = 'opencode' and new.model = 'beam-free' then
    new.cost_amount := 0;
    new.price_version := 'opencode-console-2026-12-02-beam-free';
  elsif new.provider = 'deepseek' and new.model in ('deepseek-flash','deepseek-v4-flash','deepseek-v4-flash-vision-exp','deepseek-v4-pro') then
    if new.input_tokens is null or new.output_tokens is null then return new; end if;
    if new.input_tokens = 0 then hit := 0; miss := 0; end if;
    hit := coalesce(hit, new.input_tokens - miss);
    miss := coalesce(miss, new.input_tokens - hit);
    if hit is null or miss is null or least(hit, miss) < 0 or hit + miss <> new.input_tokens then return new; end if;
    -- https://api-docs.deepseek.com/quick_start/pricing/
    -- Weekday peak windows exclude Chinese public holidays (State Council
    -- 2026 notice no. 10). Keep uncertain future weekday tariffs unpriced.
    peak_window := extract(isodow from utc_start) <= 5 and
      (extract(hour from utc_start) between 1 and 3 or extract(hour from utc_start) between 6 and 9);
    if peak_window then
      if utc_start::date not between date '2026-12-01' and date '2027-12-31' then return new; end if;
      peak_window := not (utc_start::date <@ datemultirange(
        daterange('2027-01-01','2027-01-03','[]'), daterange('2027-02-05','2027-02-13','[]'),
        daterange('2027-04-03','2027-04-05','[]'), daterange('2027-05-01','2027-05-05','[]'),
        daterange('2027-06-09','2027-06-09','[]'), daterange('2027-09-15','2027-09-15','[]'),
        daterange('2027-10-01','2027-10-07','[]')));
      if peak_window then multiplier := 2; end if;
    end if;
    if new.model = 'deepseek-v4-pro' then
      new.cost_amount := multiplier * (hit * 0.022 + miss * 0.66 + new.output_tokens * 1.98) / 1000000;
    else
      new.cost_amount := multiplier * (hit * 0.003 + miss * 0.15 + new.output_tokens * 0.6) / 1000000;
    end if;
    new.price_version := 'deepseek-2026-12-02-' || case when peak_window then 'peak' else 'offpeak' end;
  else
    return new;
  end if;
  new.cost_source := 'published_rate';
  new.cost_currency := 'USD';
  return new;
end;
$$;
revoke all on function workflow_private.price_model_request() from public, anon, authenticated;
create trigger price_model_request before insert or update on public.model_request_usage
for each row execute function workflow_private.price_model_request();

-- The restricted Worker can only open and finish its own class of requests.
create function workflow_private.model_request_start(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := (p->>'owner_user_id')::uuid;
  run uuid := (p->>'run_id')::uuid;
begin
  if run is not null and not exists (
    select 1 from public.workflow_live_runs r where r.run_id = run and r.owner_user_id = owner_id
  ) then raise exception 'MODEL_REQUEST_RUN_OWNER_MISMATCH'; end if;
  insert into public.model_request_usage(request_id, surface, owner_user_id, run_id, node_id, provider, model, started_at)
  values ((p->>'request_id')::uuid, 'workflow', owner_id, run, p->>'node_id', p->>'provider', p->>'model',
          coalesce((p->>'started_at')::timestamptz,clock_timestamp()));
end;
$$;

create function workflow_private.model_request_finish(request uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p->>'status' not in ('succeeded','failed','interrupted') or p->>'status' is null then
    raise exception 'MODEL_REQUEST_INVALID_TERMINAL_STATUS';
  end if;
  update public.model_request_usage set
    status = p->>'status', finished_at = coalesce((p->>'finished_at')::timestamptz,clock_timestamp()),
    provider_request_id = p->>'provider_request_id', error_code = p->>'error_code',
    input_tokens = (p->>'input_tokens')::bigint, output_tokens = (p->>'output_tokens')::bigint,
    cache_read_tokens = (p->>'cache_read_tokens')::bigint, cache_miss_tokens = (p->>'cache_miss_tokens')::bigint,
    cache_write_tokens = (p->>'cache_write_tokens')::bigint,
    cost_amount = (p->>'cost_amount')::numeric, cost_currency = p->>'cost_currency', cost_source = p->>'cost_source'
  where request_id = request and surface = 'workflow' and status = 'started';
end;
$$;
revoke all on function workflow_private.model_request_start(jsonb), workflow_private.model_request_finish(uuid,jsonb) from public, anon, authenticated;
grant execute on function workflow_private.model_request_start(jsonb), workflow_private.model_request_finish(uuid,jsonb) to workflow_worker;
notify pgrst, 'reload schema';
