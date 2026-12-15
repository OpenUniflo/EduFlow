alter table public.execution_resource_spans add column phase text not null default 'execution'
  check (phase in ('execution','evaluation'));
