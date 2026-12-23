#!/usr/bin/env bash
# Only the disposable bootstrap. Exercise the access check itself as well as RLS.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/plan-c/local-candidate.sh bootstrap
check_local_candidate
precheck <tests/fixtures/plan-c/client-writes.sql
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
probe 'alter table public.user_material_states disable row level security;' 'authenticated|user_material_states|UPDATE|missing grant or RLS'
check_local_candidate
