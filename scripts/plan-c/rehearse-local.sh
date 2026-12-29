#!/usr/bin/env bash
# Local synthetic bootstrap only. No linked project, DB URL, host dump or credentials.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/plan-c/local-candidate.sh bootstrap
check_local_candidate
transfer=$(cat scripts/plan-c/restore-pgmq.sh)
[[ -n $transfer ]]
fixture=tests/fixtures/plan-c/course-release.sql
[[ $(tail -1 "$fixture") == "rollback;" ]]
# Commit only in the scratch database. The database and archive never leave Docker.
{
  if [[ ${1:-} == --delivery-copy ]]; then
    python3 scripts/plan-c/prepare-deliveries.py || exit 1
  else
    [[ $# == 0 ]] || exit 1
    sed '$s/^rollback;$/commit;/' "$fixture"
  fi
  echo "-- end synthetic fixture"
  cat tests/fixtures/plan-c/post-backup.sql
  echo "-- end backup changes"
  cat tests/fixtures/plan-c/audited-positions.sql scripts/plan-c/stage-mappings.sql
  echo "-- end staging"
  cat scripts/plan-c/replay-ledger.sql
  echo "-- end replay"
  cat scripts/plan-c/verify-preview.sql
  echo "-- end verification"
  cat scripts/plan-c/reconcile.sql
  echo "-- end report"
  cat scripts/plan-c/check-client-writes.sql
} | docker exec -i -e "REHEARSAL_MODE=${1:-}" "$container" bash -c "$transfer
$(cat <<'INNER'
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
  rm -f "$dir/acl" "$dir/report" "$dir/verify" "$dir/stage" "$dir/first" "$dir/second" "$dir/before" "$dir/changes" "$dir/replay" "$dir/input" "$dir/base" "$dir/current" "$dir/fixture" "$dir/delta"
  rmdir "$dir"
}
trap cleanup EXIT
cat >"$dir/input"
sed '/^-- end synthetic fixture$/,$d' "$dir/input" >"$dir/fixture"
sed '1,/^-- end synthetic fixture$/d; /^-- end backup changes$/,$d' "$dir/input" >"$dir/changes"
sed '1,/^-- end backup changes$/d; /^-- end staging$/,$d' "$dir/input" >"$dir/stage"
sed '1,/^-- end staging$/d; /^-- end replay$/,$d' "$dir/input" >"$dir/replay"
sed '1,/^-- end replay$/d; /^-- end verification$/,$d' "$dir/input" >"$dir/verify"
sed '1,/^-- end verification$/d; /^-- end report$/,$d' "$dir/input" >"$dir/report"
sed '1,/^-- end report$/d' "$dir/input" >"$dir/acl"
[[ -s "$dir/acl" ]]
[[ -s "$dir/report" ]]
report(){
  sql "$1" -f "$dir/report"
}
[[ -s "$dir/verify" ]]
[[ -s "$dir/replay" ]]
# Capacity samples are the scratch databases and working directory only. WAL
# and the original cluster are not included. Time each individual restore.
peak=0
sample_capacity(){
  local db bytes=0
  for db in "${created[@]}"; do
    bytes=$((bytes + $(sql "$db" -c "select pg_database_size(current_database())")))
  done
  bytes=$((bytes + $(du -sb "$dir" | cut -f1)))
  if (( bytes > peak )); then peak=$bytes; fi
  echo "checkpoint=$1 scratch_bytes=$bytes peak_sampled_bytes=$peak"
}
restore(){
  local db=$1 image=$2 started
  started=${EPOCHREALTIME/./}
  # Only the empty restore target needs postgres ownership for native pgmq.
  createdb -T template0 -O postgres "$db"
  created+=("$db")
  restore_local "$db" "$image" "${pgmq_proofs[$image]}"
  sql "$db" -c "alter database \"$db\" owner to supabase_admin"
  [[ $(sql "$db" -c 'select datdba=current_user::regrole and datacl is null from pg_database where datname=current_database()') == t ]]
  local acl
  acl=$(sql "$db" -f "$dir/acl")
  [[ -z $acl ]] || { echo 'Restored client write privileges differ from contract' >&2; exit 1; }
  echo "image=${image##*/} restore_ms=$(( (${EPOCHREALTIME/./} - started) / 1000 )) archive_bytes=$(stat -c %s "$image")"
  sample_capacity "${image##*/}"
}
fingerprint(){
  sql "$1" -v ignore_ledger="${2:-false}" <<'SQL' | sha256sum
select format('select %L, count(*), md5(coalesce(string_agg(to_jsonb(r)::text, '''' order by to_jsonb(r)::text),'''')) from %I.%I r',
  schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname in ('auth','public','private','supabase_migrations')
  and not (:'ignore_ledger'::boolean and schemaname='private' and tablename='learning_point_migration_ledger')
order by schemaname,tablename
\gexec
SQL
}
name=eduflow_rehearsal_$(date +%s)_$$
dump_local postgres "$dir/base"
restore "$name" "$dir/base"
[[ $(fingerprint postgres) == "$(fingerprint "$name")" ]]
echo "bootstrap restored in ${SECONDS}s"
sql "$name" -c "set role postgres;set eduflow.rehearse_copy=on" -f "$dir/fixture"
if [[ $REHEARSAL_MODE == --delivery-copy ]]; then
  # Compare individual accessible deliveries and round order in addition to base rows.
  projection(){
    sql "$1" <<'SQL' | sha256sum
select to_jsonb(d) from public.visible_class_deliveries d order by id;
select to_jsonb(r) from public.class_task_rounds r order by round_id;
SQL
  }
  [[ $(sql "$name" -c 'select count(*) from public.class_task_releases') -gt 0 ]]
  sql "$name" -c "select count(distinct r.id) releases,count(d.id) deliveries,count(d.started_at) started,count(v.id) visible from public.class_task_releases r left join public.class_task_deliveries d on d.release_id=r.id left join public.visible_class_deliveries v on v.id=d.id"
  dump_local "$name" "$dir/current"
  for pass in 1 2; do
    copy="${name}_legacy_$pass"
    restore "$copy" "$dir/current"
    [[ $(fingerprint "$copy") == "$(fingerprint "$name")" ]]
    [[ $(projection "$copy") == "$(projection "$name")" ]]
    [[ $(report "$copy") == "$(report "$name")" ]]
    [[ $(sql "$copy" -c 'select count(*) from public.class_course_access') == 0 ]]
    echo "Legacy delivery restore $pass reconciled in ${SECONDS}s cumulative"
  done
  exit 0
fi
[[ $(sql "$name" -c 'select count(*) from public.class_task_submissions') -gt 0 ]]
# Restore the old cut and keep it separate. If submissions arrived, only
# the later consistent dump can be used. Never overwrite or merge attempts.
dump_local "$name" "$dir/before"
baseline=$(fingerprint "$name")
sql "$name" -c "set role postgres" -f "$dir/changes"
restore "${name}_before" "$dir/before"
[[ $(fingerprint "${name}_before") == "$baseline" ]]
[[ $(fingerprint "$name") != "$baseline" ]]
# Two independent sessions contend on the same delivery. The restored old cut
# is now expendable. Never use either rehearsal source or its current restore.
race_db=${name}_before
sql "$race_db" -c "set role postgres; set eduflow.race_test=on" -f "$dir/changes"
IFS='|' read -r learner teacher delivery release request < <(sql "$race_db" -c "
  select d.student_id,c.teacher_id,d.id,d.release_id,gen_random_uuid()
  from public.visible_class_deliveries d join public.class_task_releases r on r.id=d.release_id
  join public.teaching_classes c on c.id=r.class_id")
submit="select public.submit_class_artifact('$learner','$delivery','$release','$request',
  jsonb_build_object('version',2,'response',jsonb_build_object('kind','answer','text','Retry')))"
# Hold the lock until the other session is actually blocked. Time bounds keep
# failed rehearsals from silently passing as sequential calls.
parallel_calls(){
  local first=$1 next=$2 label=$3 job
  PGAPPNAME=ef_first sql "$race_db" >"$dir/first" <<SQL &
begin;
$first;
do \$wait\$
declare wait_ms numeric;
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    select round(extract(epoch from clock_timestamp()-l.waitstart)*1000,2) into wait_ms
      from pg_stat_activity a join pg_locks l on l.pid=a.pid and not l.granted
      where a.datname=current_database() and a.application_name='ef_second'
        and pg_backend_pid()=any(pg_blocking_pids(a.pid)) and l.waitstart is not null limit 1;
    if found then
      raise notice 'race=$label observed_wait_ms=%',wait_ms;
      return;
    end if;
    perform pg_sleep(0.02);
  end loop;
  raise exception 'No contention during $label';
end \$wait\$;
commit;
SQL
  job=$!
  for i in {1..30};do
    [[ $(sql "$race_db" -c "select count(*) from pg_stat_activity where datname=current_database()
      and application_name='ef_first' and query like 'do %'") == 1 ]] && break
    sleep 0.02
  done
  PGAPPNAME=ef_second sql "$race_db" -c "$next" >"$dir/second" || { wait "$job"; return 1; }
  wait "$job"
}
parallel_calls "$submit" "$submit" retry
receipt=$(cat "$dir/first")
[[ $receipt == "$(cat "$dir/second")" && -n $receipt ]]
[[ $(sql "$race_db" -c "select count(*) from public.class_task_submissions where delivery_id='$delivery'") == 1 ]]
withdraw="select * from public.withdraw_class_submission('$learner','$receipt','panel')"
review="select * from public.review_class_submission('$teacher','$receipt','$release',gen_random_uuid(),'Reviewed',
    '[{\"index\":0,\"rubric\":\"Complete\",\"passed\":true,\"evidence\":\"Reviewed\"}]')"
parallel_calls "$withdraw" "do \$\$ begin perform 1 from ($review) result; raise exception 'Accepted late review';
  exception when check_violation then if sqlerrm<>'class_submission_withdrawn' then raise; end if; end \$\$" withdraw
[[ $(sql "$race_db" -c "select public.classwork_latest_receipts(array['$delivery'::uuid])") == '[]' ]]
request=$(sql "$race_db" -c 'select gen_random_uuid()')
receipt=$(sql "$race_db" -c "select public.submit_class_artifact('$learner','$delivery','$release','$request',
  jsonb_build_object('version',2,'response',jsonb_build_object('kind','answer','text','Revised')))")
parallel_calls "select * from public.review_class_submission('$teacher','$receipt','$release',gen_random_uuid(),'Reviewed',
    '[{\"index\":0,\"rubric\":\"Complete\",\"passed\":true,\"evidence\":\"Reviewed\"}]')" \
  "select * from public.withdraw_class_submission('$learner','$receipt','panel')" review
[[ $(sql "$race_db" -c "select count(*) from public.class_task_submissions where id='$receipt'
   and withdrawn_at is not null and reviewed_at is not null and feedback='Reviewed'") == 1 ]]
[[ $(sql "$race_db" -c "select public.classwork_latest_receipts(array['$delivery'::uuid])") == '[]' ]]
[[ $(sql "$race_db" -c "select count(*) from private.class_review_log where submission_id='$receipt'
   and reviewer_id='$teacher' and feedback='Reviewed' and decision='accepted'") == 1 ]]
echo "concurrent submission replay and both review/withdrawal orders passed"
# An authenticated request may have passed the HTTP gate just before removal.
# Hold an actual membership deletion until the Micro writer is waiting.
IFS='|' read -r access room course point < <(sql "$race_db" -c "
  select a.id,a.class_id,a.course_id,r.node_id from public.class_course_access a
  join public.class_course_point_positions cp using(course_id,revision)
  join public.knowledge_node_revisions r on r.id=cp.node_revision_id
  join public.knowledge_nodes n on n.id=r.node_id and n.scope='user' limit 1")
[[ -n "$point" ]]
sql "$race_db" <<SQL
set role postgres;
begin;
insert into public.micro_learning_paths(id,knowledge_id,course_id,scope,title,mode,required,estimated_minutes,status,revision,class_edition)
  values('race-path','$point','$course','course','Private sample','learn',true,1,'published',1,true);
insert into public.micro_units(id,path_id,title,position,required,estimated_minutes)
  values('race-unit','race-path','Unit',1,true,1);
insert into public.micro_steps(id,unit_id,position,kind,title,content)
  values('race-step','race-unit',1,'explanation','Read','Sample');
insert into private.class_micro_steps(course_id,revision,node_id,path_id,path_revision,title,required,unit_id,step_id,content_digest,rule_digest,source_course_id)
  select '$course',a.revision,'$point',s.path_id,1,'Private sample',true,s.unit_id,s.step_id,s.content_digest,s.rule_digest,'$course'
  from private.micro_step_versions s cross join public.class_course_access a where s.path_id='race-path' and a.id='$access';
commit;
do \$\$ begin
  if public.require_micro_context('$learner','$course','$point','$access',array['$point'],'race-path',null)
    is distinct from '$access'::uuid then raise exception 'Expected the issued Micro access'; end if;
end \$\$;
SQL
parallel_calls "set role postgres; delete from public.teaching_class_members where student_id='$learner' and class_id='$room'" \
  "set role postgres; do \$\$ begin perform public.start_micro_for_route_v2('$learner','race-path','$course','$access',array['$point']);
     raise exception 'Revoked class access accepted'; exception when insufficient_privilege then null; end \$\$" revoke-micro
[[ $(sql "$race_db" -c "select count(*) from public.user_micro_path_progress where path_id='race-path'") == 0 ]]
dump_local "$name" "$dir/current"
restore "${name}_recovered" "$dir/current"
[[ $(fingerprint "$name") == "$(fingerprint "${name}_recovered")" ]]
for db in "$name" "${name}_recovered"; do
  sql "$db" -f "$dir/verify"
  [[ $(sql "$db" -c 'select count(*) from private.class_review_log') == 3 ]]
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
baseline=$(report "$name")
[[ -n $baseline && $baseline == "$(report "${name}_recovered")" ]]
# Check the projections separately. Matching restored rows alone would also
# pass if both copies had the same broken permission or integrity projection.
[[ $(sql "$name" -v summary="$baseline" <<'SQL'
select (r#>>'{class,invalid}')::int+(r#>>'{outputs,invalid}')::int+
  (r->>'evaluationMismatch')::int+(r->>'invalidReferences')::int,
  r#>>'{class,receipts}', r#>>'{class,withdrawn}'
from (select :'summary'::jsonb r) snapshot;
SQL
) == '0|4|1' ]]
echo "verified receipts, rounds, output references and visible progress"
echo "synthetic course and receipts restored in ${SECONDS}s cumulative"
# A post-backup mapping decision. Exercise partial failure and idempotent replay
# separately from the full receipt restore. No automatic merging of submissions.
stage(){
  sql "$name" <<SQL
begin;
\i $dir/stage
$1
\i $dir/replay
commit;
SQL
}
# A mapping decision alone may never grant access or change identities, progress or evidence.
before_mapping=$(fingerprint "$name" true)
stage ""
[[ $before_mapping == "$(fingerprint "$name" true)" ]]
[[ $(sql "$name" -c "select count(*) from private.learning_point_migration_ledger where
 (decision='reference' and position_key like 'added:%') or (decision='copy' and position_key like 'edited:%')
 or (decision='review' and reason='unverified-source' and position_key like 'unknown:%')
 or (decision='review' and reason='unverified-source' and position_key like 'forged:%')
 or (decision='review' and reason='unverified-copy' and position_key like 'lowered:%')") == 5 ]]
staged=$(fingerprint "$name")
stage ""
[[ $staged == "$(fingerprint "$name")" ]]
echo "A46 verified added, edited, unknown, forged and lowered requirements; repeat unchanged"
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
[[ $baseline == "$(report "$name")" && $baseline == "$(report "${name}_recovered")" ]]
sql "$name" -c "select count(*) as migrations,pg_database_size(current_database()) as bytes from supabase_migrations.schema_migrations"
du -b "$dir/base" "$dir/current" | cut -f1
sample_capacity replay
echo "restored and reconciled after rollback and duplicate replay in ${SECONDS}s"
INNER
)"
