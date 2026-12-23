#!/usr/bin/env bash
# From the repository root, pass the temporary bootstrap directory after starting
# only migrations 1..220 under project_id eduflow-plan-c-upgrade. Never a URL.
set -euo pipefail
dir=${1:?Provide the isolated legacy project directory}
config="$dir/supabase/config.toml"
source scripts/plan-c/local-candidate.sh upgrade
grep -Fxq "project_id = \"$project\"" "$config"
! grep -q '^\[remotes\.' "$config" || exit 1
[[ ! -e "$dir/supabase/.temp/project-ref" ]]
sql(){
  docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres "$@"
}
[[ $(sql -c 'select count(*) from supabase_migrations.schema_migrations') == 220 ]]
if [[ $(sql -c 'select count(*) from auth.users') == 0 ]]; then
  sql -c "set plan_c.fixture='isolated-upgrade'" -f - <tests/fixtures/plan-c/legacy-upgrade.sql
fi
[[ $(sql -c "select count(*) from public.courses where id like 'sample-upgrade-%'") == 1 ]]
fingerprint(){
  sql <<'SQL' | sha256sum
select to_jsonb(r) from public.class_course_editions r order by course_id,revision;
select to_jsonb(r) from public.class_task_releases r order by id;
select to_jsonb(d) from public.class_task_deliveries d order by id;
select to_jsonb(s)-'reviewed_at' from public.class_task_submissions s order by id;
select to_jsonb(s) from public.user_knowledge_states s order by user_id,node_id;
SQL
}
before=$(fingerprint)
cp "$dir"/candidate/*.sql "$dir/supabase/migrations/"
for run in 1 2;do
  pnpm exec supabase migration up --local --workdir "$dir"
  check_local_candidate
  [[ $(fingerprint) == "$before" ]]
  sql <<'SQL'
do $$
begin
  if (select count(*) from public.visible_class_deliveries)<>2
    or (select count(*) from public.class_task_submissions)<>2
    or exists(select from public.class_task_submissions where reviewed_at is not null)
    or exists(select from public.class_course_access)
    or exists(select from public.class_course_point_positions)
    or exists(select from public.user_knowledge_states)
    or exists(select from private.learning_point_migration_ledger) then
    raise exception 'Unexpected history change or implicit grant';
  end if;
end $$;
SQL
  echo "Upgrade pass $run reconciled in ${SECONDS}s cumulative"
done
sql <tests/fixtures/plan-c/legacy-archive.sql

# Local upgrade fixture only. Replay the same batch twice and roll it back.
{
  echo "begin; set local plan_c.source='local';"
  cat scripts/plan-c/{legacy-class-review,stage-mappings,replay-ledger}.sql
  echo 'create temporary table first_review on commit drop as select * from private.learning_point_migration_ledger;'
  echo 'drop table pg_temp.audited_positions,pg_temp.batch;'
  cat scripts/plan-c/{legacy-class-review,stage-mappings,replay-ledger}.sql
  cat scripts/plan-c/check-legacy-review.sql
} | sql
[[ $(fingerprint) == "$before" ]]
sql <tests/fixtures/plan-c/platform-publish.sql
sql <tests/fixtures/plan-c/micro-publication.sql
