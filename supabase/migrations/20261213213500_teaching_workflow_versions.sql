-- Insert-only teacher versions. Releases own their copy, independent of the original draft.
create table public.teaching_workflow_versions (
 id uuid primary key default gen_random_uuid(),
 owner_user_id uuid not null references auth.users(id) on delete cascade,
 digest text not null check(length(digest)=64),
 document jsonb not null,
 created_at timestamptz not null default now(),
 unique(owner_user_id,digest)
);
alter table public.teaching_workflow_versions enable row level security;
revoke all on public.teaching_workflow_versions from anon,authenticated;
grant select,insert on public.teaching_workflow_versions to service_role;
create policy own_teaching_version on public.teaching_workflow_versions
 for select to authenticated using (auth.uid()=owner_user_id);
notify pgrst,'reload schema';
