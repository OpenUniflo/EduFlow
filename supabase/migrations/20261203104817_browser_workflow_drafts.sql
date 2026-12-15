create table public.browser_workflow_drafts (
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  workflow_id uuid not null,
  version integer not null default 1 check (version > 0),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (owner_user_id, workflow_id)
);

alter table public.browser_workflow_drafts enable row level security;
revoke all on public.browser_workflow_drafts from public, anon, authenticated;
grant select on public.browser_workflow_drafts to authenticated;
grant all on public.browser_workflow_drafts to service_role;

create policy "Owner reads browser workflow drafts" on public.browser_workflow_drafts
  for select to authenticated using (owner_user_id = (select auth.uid()));
