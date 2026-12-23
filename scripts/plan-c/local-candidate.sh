# Sourced by the two local rehearsals from the repository root.
instance=${PLAN_C_LOCAL_INSTANCE:-}
[[ -z $instance || $instance =~ ^[0-9]{1,8}$ ]] || exit 1
case "$1" in bootstrap|upgrade) ;; *) exit 1 ;; esac
project=eduflow-plan-c-$1${instance:+-$instance}
container=supabase_db_$project
candidate_database=postgres
precheck() {
  docker exec -i "$container" env PGUSER=supabase_admin PGHOST=/var/run/postgresql \
    psql -d "$candidate_database" -X -qAt -v ON_ERROR_STOP=1 "$@"
}
check_local_candidate() {
  local isolation mismatches
  precheck -c 'select version from supabase_migrations.schema_migrations order by version' </dev/null |
    pnpm exec tsx scripts/plan-c/migration-history.ts
  mismatches=$(precheck <scripts/plan-c/check-client-writes.sql) || return 1
  if [[ -n "$mismatches" ]]; then
    echo "Client write surface changed. Review check-client-writes.sql." >&2
    return 1
  fi
  # pg_dump skips extension-owned queues. Refuse to rehearse with jobs,
  # storage drift or unexpected grants, even if the user table is empty.
  isolation=$(precheck <scripts/plan-c/check-isolation.sql)
  if [[ $isolation != '0|0|0|0|0|0|0|0|0|0|0' ]]; then
    echo "Isolation check failed. Review check-isolation.sql counters: $isolation" >&2
    exit 1
  fi
}
