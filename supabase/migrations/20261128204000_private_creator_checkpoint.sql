create table public.private_creator_checkpoints(
 brief_id uuid primary key references public.assistant_messages(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 revision integer not null check(revision>0), progress jsonb not null check(octet_length(progress::text)<=262144)
);
alter table public.private_creator_checkpoints enable row level security;
revoke all on public.private_creator_checkpoints from public,anon,authenticated;
grant select,insert,update on public.private_creator_checkpoints to service_role;
