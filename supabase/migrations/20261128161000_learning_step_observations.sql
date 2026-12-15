create table public.learning_step_observations (
 user_id uuid not null references auth.users(id) on delete cascade,
 event_id uuid not null, visit_id uuid not null, ordinal integer not null check(ordinal>=0),
 course_id text references public.courses(id), path_id text not null references public.micro_learning_paths(id),
 path_revision integer not null, step_id text not null references public.micro_steps(id),
 kind text not null check(kind in ('enter','hidden','resume','explanation','leave')),
 visible_ms integer not null check(visible_ms>=0), recorded_at timestamptz not null default now(),
 primary key(user_id,event_id), unique(user_id,visit_id,ordinal)
);
create index learning_step_observations_user_time on public.learning_step_observations(user_id,recorded_at);
alter table public.learning_step_observations enable row level security;
revoke all on public.learning_step_observations from public,anon,authenticated;
grant select,insert on public.learning_step_observations to service_role;
