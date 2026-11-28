-- A learner's explicit scope choice survives reopening their course or home route.
create table public.personal_learning_focus (
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id text not null references public.courses(id) on delete cascade,
  assignment_id text,
  primary key (user_id,course_id),
  foreign key (course_id,assignment_id) references public.course_assignments(course_id,id) on delete cascade
);
alter table public.personal_learning_focus enable row level security;
revoke all on public.personal_learning_focus from public,anon,authenticated;
grant select,insert,update on public.personal_learning_focus to service_role;
