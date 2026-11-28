alter table public.personal_learning_interactions
  add column goal_assignment_id text,
  add column scoped boolean not null default false,
  add column selection_source text check(selection_source in ('recommended','alternative','direct_check'));
