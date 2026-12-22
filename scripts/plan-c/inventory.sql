-- P0/P1. Run with psql on an isolated local snapshot. Aggregate counts only.
\set ON_ERROR_STOP on
begin transaction isolation level repeatable read read only;
set local statement_timeout = '30s';
set local lock_timeout = '2s';

select count(*) as migrations, max(version) as latest
from supabase_migrations.schema_migrations;

select count(*) as tables,
       count(*) filter (where relrowsecurity) as rls_enabled,
       (select count(*) from pg_policies where schemaname = 'public') as policies,
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace) as routines,
       (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where not t.tgisinternal and c.relnamespace = 'public'::regnamespace) as triggers
from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p');

select count(*) as assignments,
       count(*) filter (where links.total = 0) as unplaced,
       count(*) filter (where links.total > 1) as multiple_nodes,
       count(*) filter (where links.invalid) as missing_course_coverage
from public.course_assignments a
cross join lateral (
  select count(*) as total, bool_or(not exists (
    select 1 from public.curriculum_coverages c
    where c.course_id = ac.course_id and c.node_id = ac.node_id
  )) as invalid
  from public.assignment_coverages ac
  where ac.course_id = a.course_id and ac.assignment_id = a.id
) links;

select count(*) as releases,
       count(*) filter (where e.course_id is null) as missing_edition,
       count(*) filter (where e.course_id is not null and not exists (
         select 1 from jsonb_array_elements(e.course_map->'chapters') ch,
           jsonb_array_elements(ch->'nodes') n, jsonb_array_elements(n->'tasks') t
         where t->>'id' = r.task_id
       )) as missing_task
from public.class_task_releases r
left join public.class_course_editions e on e.course_id = r.course_id and e.revision = r.draft_revision;

select count(*) as submissions, count(*) filter (where withdrawn_at is not null) as withdrawn,
       count(*) filter (where artifact is not null) as artifacts,
       count(*) filter (where d.round_id is distinct from r.round_id) as mismatched_round
from public.class_task_submissions s
join public.class_task_deliveries d on d.id = s.delivery_id
join public.class_task_releases r on r.id = d.release_id;

select (select count(*) from public.user_micro_path_progress) as path_progress,
       (select count(*) from public.knowledge_evidence) as evidence,
       (select count(*) from public.learning_attempts) as attempts,
       (select count(*) from public.user_knowledge_states) as knowledge_states;
-- These relations are consumed exclusively by the authenticated API.
do $$
declare
  target regclass;
  browser_role text;
begin
  foreach target in array array[
    'public.teaching_classes'::regclass, 'public.teaching_class_members'::regclass,
    'public.class_course_editions'::regclass, 'public.class_task_releases'::regclass,
    'public.class_task_deliveries'::regclass, 'public.class_task_submissions'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = target) then
      raise exception 'RLS disabled on %', target;
    end if;
    foreach browser_role in array array['anon', 'authenticated'] loop
      if has_any_column_privilege(browser_role, target, 'SELECT,INSERT,UPDATE,REFERENCES')
         or has_table_privilege(browser_role, target, 'DELETE,TRUNCATE,TRIGGER') then
        raise exception 'Unexpected direct access for % on %', browser_role, target;
      end if;
    end loop;
  end loop;
end $$;
-- A course-scoped path without a placement cannot be issued or made public.
select p.required,exists(select from public.curriculum_coverages cc
  where cc.course_id=p.course_id and cc.node_id=p.knowledge_id) as placed,count(*) as course_paths
from public.micro_learning_paths p where p.status='published' and p.mode='learn' and p.scope='course'
group by 1,2 order by 1,2;
rollback;
