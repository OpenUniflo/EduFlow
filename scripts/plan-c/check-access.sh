#!/usr/bin/env bash
# Only the disposable bootstrap. Exercise the access check itself as well as RLS.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/plan-c/local-candidate.sh bootstrap
check_local_candidate
precheck <tests/fixtures/plan-c/client-writes.sql
read_boundary(){
  {
    echo 'begin;'
    if [[ "$1" == regress ]]; then
      echo "create or replace function public.can_read_course(p_course_id text) returns boolean language sql stable as 'select true';"
    fi
    cat tests/fixtures/plan-c/course-read-boundaries.sql
    echo 'rollback;'
  } | precheck
}
read_boundary expected
if error=$(read_boundary regress 2>&1) || [[ "$error" != *"Unexpected course visibility"* ]]; then
  echo 'Course read control did not detect widened access' >&2
  exit 1
fi
read_boundary restored
probe(){
  local report
  report=$({
    echo 'begin;'
    echo "$1"
    cat scripts/plan-c/check-client-writes.sql
    echo 'rollback;'
  } | precheck)
  grep -Fxq "$2" <<<"$report" || { echo "Missing expected rejection: $2" >&2; exit 1; }
}
probe 'grant update on public.courses to authenticated;' 'authenticated|courses|UPDATE|unexpected'
probe 'grant update(title) on public.courses to anon;' 'anon|courses|UPDATE|unexpected'
probe 'grant delete on public.user_course_states to public;' 'authenticated|user_course_states|DELETE|unexpected'
probe 'grant usage on sequence public.assistant_messages_sequence_seq to anon;' 'anon|assistant_messages_sequence_seq|sequence|unexpected'
probe 'revoke insert on public.assistant_sessions from authenticated;' 'authenticated|assistant_sessions|INSERT|missing grant or RLS'
probe 'alter table public.user_material_states disable row level security;' 'authenticated|user_material_states|SELECT|missing grant or RLS'
probe 'grant update(progress) on public.user_material_states to authenticated;' 'authenticated|user_material_states|UPDATE|unexpected'
probe 'grant select on public.user_course_states to anon;' 'anon|user_course_states|SELECT|unexpected'
probe 'create policy example_activity_write on public.user_course_states for insert to authenticated with check (true);' 'authenticated|user_course_states|INSERT|legacy activity policy'
check_local_candidate
