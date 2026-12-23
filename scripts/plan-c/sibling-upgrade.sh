# Sourced only by check-upgrade.sh. Keep the same legacy fixtures and tests on
# small runners without the disk space for a second Docker stack. Never accept
# a caller-supplied host, role, database, credential, project or backup.
local_admin() {
  docker exec -i "$container" env PGUSER=supabase_admin PGHOST=/var/run/postgresql "$@"
}

migrate() {
  [[ $candidate_database =~ ^eduflow_upgrade_[0-9]+_[0-9]+$ ]]
  [[ $(docker port "$container" 5432/tcp) == 127.0.0.1:57322 ]]
  local password
  password=$(docker exec "$container" printenv POSTGRES_PASSWORD)
  PGPASSWORD="$password" pnpm exec supabase migration up --workdir "$dir" \
    --db-url "postgresql://postgres@127.0.0.1:57322/$candidate_database?sslmode=disable"
}

prepare_sibling() {
  [[ -n $instance && $(docker port "$container" 5432/tcp) == 127.0.0.1:57322 ]]
  check_local_candidate
  [[ $(precheck -c 'select (select count(*) from auth.users)+(select count(*) from storage.objects)') == 0 ]]
  baseline_catalog=$(precheck <scripts/plan-c/catalog.sql)
  [[ -n $baseline_catalog ]]
  dir=$(node scripts/plan-c/bootstrap.mjs --upgrade)
  grep -Fxq "project_id = \"eduflow-plan-c-upgrade-$instance\"" "$dir/supabase/config.toml"
  [[ ! -e "$dir/supabase/.temp/project-ref" ]]
  ! grep -q '^\[remotes\.' "$dir/supabase/config.toml" || exit 1
  candidate_database="eduflow_upgrade_${instance}_$$"
  local_admin createdb -T template0 -O postgres "$candidate_database"
  trap 'local_admin dropdb "$candidate_database"' EXIT
  precheck <<'SQL'
create schema extensions authorization postgres;
grant usage on schema extensions to anon,authenticated,service_role;
create extension "uuid-ossp" schema extensions;
create extension pgcrypto schema extensions;
SQL
  # Copy provider definitions only. Application policies on storage.objects
  # reference courses and are installed by the migrations under test.
  local_admin bash -s -- "$candidate_database" <<'BASH'
set -euo pipefail
temp=$(mktemp -d)
trap 'rm "$temp/schema" "$temp/objects"; rmdir "$temp"' EXIT
pg_dump -Fc --schema-only -n auth -n storage postgres > "$temp/schema"
pg_restore -l "$temp/schema" | grep -v ' POLICY storage ' > "$temp/objects"
pg_restore --exit-on-error --use-list="$temp/objects" -d "$1" "$temp/schema"
BASH
  [[ $(precheck -c "select count(*) from pg_class where relnamespace='public'::regnamespace") == 0 ]]
  migrate
}
