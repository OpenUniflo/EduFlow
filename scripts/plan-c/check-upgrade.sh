#!/usr/bin/env bash
# From the repository root, pass the temporary bootstrap directory after starting
# only migrations 1..220 under project_id eduflow-plan-c-upgrade. Never a URL.
# Or use --sibling with a numbered, empty bootstrap at 127.0.0.1:57322.
set -euo pipefail
[[ $# == 1 ]] || exit 1
dir=${1:?Provide the isolated legacy project directory}
if [[ "$dir" == --sibling ]]; then
  source scripts/plan-c/local-candidate.sh bootstrap
  source scripts/plan-c/sibling-upgrade.sh
  prepare_sibling
else
  source scripts/plan-c/local-candidate.sh upgrade
  grep -Fxq "project_id = \"$project\"" "$dir/supabase/config.toml"
  ! grep -q '^\[remotes\.' "$dir/supabase/config.toml" || exit 1
  [[ ! -e "$dir/supabase/.temp/project-ref" ]]
  migrate(){ pnpm exec supabase migration up --local --workdir "$dir"; }
fi
sql(){
  docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d "$candidate_database" "$@"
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
-- All four legacy fixture deliveries are visible at cutover. Supply their
-- expected activity only on the old schema. The real column on the right
-- takes precedence after migration, so a lost grant changes the fingerprint.
select jsonb_build_object('active',true) || to_jsonb(d) from public.class_task_deliveries d order by id;
select to_jsonb(s)-'reviewed_at' from public.class_task_submissions s order by id;
select to_jsonb(s) from public.user_knowledge_states s order by user_id,node_id;
SQL
}
before=$(fingerprint)
cp "$dir"/candidate/*.sql "$dir/supabase/migrations/"
for run in 1 2;do
  migrate
  check_local_candidate
  [[ $(fingerprint) == "$before" ]]
  report=$(sql <scripts/plan-c/reconcile.sql | sha256sum)
  if [[ $run == 1 ]]; then first_report=$report; else [[ $report == "$first_report" ]]; fi
  sql <<'SQL'
do $$
begin
  if (select count(*) from public.visible_class_deliveries)<>4
    or (select count(*) from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
        where r.task_id='legacy' and r.draft_revision=1)<>2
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
  echo 'create temporary table upgrade_report on commit drop as'
  cat scripts/plan-c/reconcile.sql
  cat scripts/plan-c/check-legacy-review.sql
} | sql
[[ $(fingerprint) == "$before" ]]
sql <tests/fixtures/plan-c/platform-publish.sql
sql <tests/fixtures/plan-c/micro-publication.sql

if [[ "$candidate_database" != postgres ]]; then
  upgraded=$(precheck <scripts/plan-c/catalog.sql)
  [[ -n $upgraded && "$upgraded" == "$baseline_catalog" ]] || {
    echo "Catalog differs from the clean bootstrap" >&2
    exit 1
  }
  echo "Matched $(wc -l <<<"$upgraded") catalog objects after legacy upgrade"
fi
