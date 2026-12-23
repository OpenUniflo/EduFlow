-- Preview only. Read as an administrator. Every counter must be zero before
-- the offline rehearsal. This checks policy inventory, not predicate semantics:
-- also exercise reads and attempted replacement with independent JWTs.
with expected_buckets(id, is_public, size_mib, required) as (values
  ('course-materials', false, 50, true),
  ('material-parser-artifacts', false, 100, true),
  ('workflow-files', false, 20, true),
  ('user-evidence', false, 1, true),
  ('micro-h5p', true, 50, true),
  ('eduflow-mcp-catalog', false, 32, false)
), expected_policies(policyname, cmd, grantee) as (values
  ('course_materials_anon_public_read', 'SELECT', 'anon'),
  ('course_materials_authenticated_read', 'SELECT', 'authenticated'),
  ('course_materials_own_insert', 'INSERT', 'authenticated'),
  ('course_materials_own_update', 'UPDATE', 'authenticated'),
  ('course_materials_own_delete', 'DELETE', 'authenticated'),
  ('user_evidence_owner_read', 'SELECT', 'authenticated')
), actual_policies as (
  select policyname, cmd, roles, permissive from pg_policies
  where schemaname = 'storage' and tablename = 'objects'
), clients(role_name) as (values ('anon'), ('authenticated'))
select
  (select count(*) from expected_buckets e full join storage.buckets b using(id)
   where e.id is null or (b.id is null and e.required)
     or (b.id is not null and (b.public is distinct from e.is_public
       or b.file_size_limit is distinct from e.size_mib * 1048576))) as bucket_mismatches,
  (select count(*) from expected_policies e full join actual_policies a using(policyname)
   where a.cmd is distinct from e.cmd or a.roles is distinct from array[e.grantee]::name[]
     or a.permissive <> 'PERMISSIVE') as policy_mismatches,
  (select (not relrowsecurity)::int from pg_class where oid = 'storage.objects'::regclass) as objects_rls_disabled,
  (select count(*) from clients where has_schema_privilege(role_name, 'pgmq', 'usage')
    or has_table_privilege(role_name, 'pgmq.q_workflow_v2', 'select,insert,update,delete,truncate')
    or has_table_privilege(role_name, 'pgmq.a_workflow_v2', 'select,insert,update,delete,truncate')) as queue_grants,
  (select count(*) from clients cross join pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('workflow_v2_enqueue','workflow_v2_resume','workflow_v2_delete','workflow_v2_archive')
    and has_function_privilege(role_name, p.oid, 'execute')) as queue_rpc_grants,
  (select count(*) from pg_trigger where tgrelid = 'pgmq.q_workflow_v2'::regclass
    and not tgisinternal and tgenabled <> 'D') as queue_triggers,
  (select count(*) from pgmq.list_queues() where queue_name <> 'workflow_v2') as other_queues,
  (select count(*) from pgmq.q_workflow_v2) as pending_messages,
  (select count(*) from pgmq.a_workflow_v2) as archived_messages,
  (select count(*) from public.workflow_live_runs) as run_rows,
  (select count(*) from public.workflow_run_jobs) as job_rows;
