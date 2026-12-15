alter table public.learning_step_observations
  add column client_at timestamptz,
  add column active_ms integer check (active_ms between 0 and visible_ms);
