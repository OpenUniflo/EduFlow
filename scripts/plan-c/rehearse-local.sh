#!/usr/bin/env bash
# Local synthetic bootstrap only. No linked project, DB URL, host dump or credentials.
set -euo pipefail
cd "$(dirname "$0")/../.."
fixture=tests/fixtures/plan-c/course-release.sql
[[ $(tail -1 "$fixture") == "rollback;" ]]
# Commit only in the scratch database. The database and archive never leave Docker.
{ sed '$s/^rollback;$/commit;/' "$fixture"
  echo "-- end synthetic fixture"
  cat tests/fixtures/plan-c/post-backup.sql
  echo "-- end backup changes"
  cat scripts/plan-c/replay-ledger.sql
} | docker exec -i supabase_db_eduflow-plan-c-bootstrap bash -c "$(cat <<'INNER'
set -euo pipefail
export PGUSER=supabase_admin PGHOST=/var/run/postgresql
export PGOPTIONS="-c lock_timeout=3s -c statement_timeout=60s"
sql(){ psql -X -qAt -v ON_ERROR_STOP=1 -d "$@"; }
# Fail closed on a populated bootstrap or a live workflow queue. pg_dump skips
# extension-owned queues. This rehearsal intentionally cannot handle live jobs.
[[ $(sql postgres -c "select count(*) from auth.users") == 0 ]]
[[ $(sql postgres -c "select count(*) from storage.objects") == 0 ]]
[[ $(sql postgres -c "select count(*) from public.class_task_submissions") == 0 ]]
[[ $(sql postgres -c "select string_agg(queue_name,',') from pgmq.list_queues()") == workflow_v2 ]]
[[ $(sql postgres -c "select (select count(*) from pgmq.a_workflow_v2)+(select count(*) from pgmq.q_workflow_v2)") == 0 ]]
dir=$(mktemp -d)
created=()
cleanup(){
  for db in "${created[@]}";do dropdb "$db";done
  rm -f "$dir/before" "$dir/changes" "$dir/replay" "$dir/input" "$dir/base" "$dir/current" "$dir/fixture" "$dir/delta"
  rmdir "$dir"
}
trap cleanup EXIT
cat >"$dir/input"
sed '/^-- end synthetic fixture$/,$d' "$dir/input" >"$dir/fixture"
sed '1,/^-- end synthetic fixture$/d; /^-- end backup changes$/,$d' "$dir/input" >"$dir/changes"
sed '1,/^-- end backup changes$/d' "$dir/input" >"$dir/replay"
[[ -s "$dir/replay" ]]
restore(){
  local db=$1 image=$2
  createdb -T template0 "$db"
  created+=("$db")
  local pattern=' (SCHEMA|EXTENSION) - pgmq '
  pg_restore -l "$image" | grep -E "$pattern" | pg_restore -L /dev/stdin --exit-on-error -d "$db" "$image"
  sql "$db" -c "set role postgres;select pgmq.create('workflow_v2');"
  pg_restore -l "$image" | grep -Ev "$pattern" | pg_restore -L /dev/stdin --exit-on-error -d "$db" "$image"
}
dump(){
  pg_dump -Fc --no-publications --no-subscriptions "$1" >"$2"
}
fingerprint(){
  sql "$1" <<'SQL' | sha256sum
select format('select %L, count(*), md5(coalesce(string_agg(to_jsonb(r)::text, '''' order by to_jsonb(r)::text),'''')) from %I.%I r',
  schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname in ('auth','public','private','supabase_migrations')
order by schemaname,tablename
\gexec
SQL
}
name=eduflow_rehearsal_$(date +%s)_$$
dump postgres "$dir/base"
restore "$name" "$dir/base"
[[ $(fingerprint postgres) == "$(fingerprint "$name")" ]]
echo "bootstrap restored in ${SECONDS}s"
sql "$name" -c "set role postgres;set eduflow.rehearse_copy=on" -f "$dir/fixture"
[[ $(sql "$name" -c 'select count(*) from public.class_task_submissions') -gt 0 ]]
# Restore the old cut and keep it separate. If submissions arrived, only
# the later consistent dump can be used. Never overwrite or merge attempts.
dump "$name" "$dir/before"
baseline=$(fingerprint "$name")
sql "$name" -c "set role postgres" -f "$dir/changes"
restore "${name}_before" "$dir/before"
[[ $(fingerprint "${name}_before") == "$baseline" ]]
[[ $(fingerprint "$name") != "$baseline" ]]
dump "$name" "$dir/current"
restore "${name}_recovered" "$dir/current"
[[ $(fingerprint "$name") == "$(fingerprint "${name}_recovered")" ]]
for db in "$name" "${name}_recovered"; do
  [[ $(sql "$db" <<'SQL'
select count(*),
 count(*) filter(where artifact#>>'{response,text}'='First' and status='needs_revision' and feedback='Please revise' and reviewed_at is not null),
 count(*) filter(where artifact#>>'{response,text}'='Second' and withdrawn_at is not null and withdrawal_source='panel'),
 count(*) filter(where artifact#>>'{response,text}'='Third' and status='accepted' and feedback='Reviewed' and reviewed_at is not null),
 count(*) filter(where artifact->>'version'='1' and status='accepted' and feedback='Sample review')
from public.class_task_submissions;
SQL
  ) == '4|1|1|1|1' ]]
done
echo "synthetic course and receipts restored in ${SECONDS}s cumulative"
# A post-backup mapping decision. Exercise partial failure and idempotent replay
# separately from the full receipt restore. No automatic merging of submissions.
sql "$name" -c "insert into private.learning_point_migration_ledger
(source_environment,position_key,source_node_id,source_digest,rule_version,batch_id,decision,reason)
values ('local','rehearsal','unresolved',repeat('a',64),'1.6',gen_random_uuid(),'review','unverified')"
sql "$name" <<'SQL'
insert into private.learning_point_migration_ledger
(source_environment,position_key,source_node_id,source_revision_id,source_digest,rule_version,batch_id,decision,target_revision_id)
select 'local',kind||':'||n.id,r.node_id,r.id,encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex'),
       '1.6',gen_random_uuid(),kind,case when kind='copy' then n.current_revision_id else r.id end
from private.class_point_copy_sources c
join public.knowledge_node_revisions r on r.id=c.revision_id
join public.knowledge_nodes n on n.id=c.node_id
cross join (values('reference'),('copy')) kinds(kind);
SQL
[[ $(sql "$name" -c "select count(distinct decision) from private.learning_point_migration_ledger") == 3 ]]
sql "$name" -c "copy private.learning_point_migration_ledger to stdout" >"$dir/delta"
replay(){
  sql "${name}_recovered" <<SQL
begin;
create temporary table batch (like private.learning_point_migration_ledger);
\copy batch from '$dir/delta'
${2:-}
\i $dir/replay
$1;
SQL
}
before=$(fingerprint "${name}_recovered")
replay rollback
[[ $before == "$(fingerprint "${name}_recovered")" ]]
replay commit
if replay commit "update batch set source_digest=repeat('b',64) where decision='reference';" 2>"$dir/input"; then
  echo "Accepted conflicting replay" >&2; exit 1
fi
grep -q 'Conflicting mapping replay' "$dir/input"
replay commit
[[ $(fingerprint "$name") == "$(fingerprint "${name}_recovered")" ]]
sql "$name" -c "select count(*) as migrations,pg_database_size(current_database()) as bytes from supabase_migrations.schema_migrations"
du -b "$dir/base" "$dir/current" | cut -f1
echo "restored and reconciled after rollback and duplicate replay in ${SECONDS}s"
INNER
)"
