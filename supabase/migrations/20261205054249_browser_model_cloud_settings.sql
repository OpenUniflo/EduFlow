create table public.browser_model_cloud_settings (
  owner_user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_configuration text not null check (char_length(encrypted_configuration) between 40 and 16384),
  updated_at timestamptz not null default now()
);

alter table public.browser_model_cloud_settings enable row level security;
revoke all on public.browser_model_cloud_settings from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.browser_model_cloud_settings to service_role;
