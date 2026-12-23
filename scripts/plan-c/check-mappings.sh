#!/usr/bin/env bash
# Local synthetic revisions only. No linked project or network connection.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/plan-c/local-candidate.sh bootstrap
check_local_candidate
fixture=tests/fixtures/plan-c/course-release.sql
[[ $(tail -1 "$fixture") == "rollback;" ]]
{
  echo "set role postgres; set eduflow.rehearse_copy=on;"
  sed '$d' "$fixture"
  cat tests/fixtures/plan-c/audited-positions.sql
  cat <<'SQL'
insert into audited_positions
select source_environment,replace(position_key,'edited:','wrong-copy:'),source_node_id,source_revision_id,
  source_revision_id,original_base,retained_base,snapshot_digest,batch_id
from audited_positions where position_key like 'edited:%';
SQL
  cat scripts/plan-c/stage-mappings.sql scripts/plan-c/replay-ledger.sql scripts/plan-c/replay-ledger.sql
  cat <<'SQL'
with revisions as (
  select id,node_id,jsonb_build_object('nodeId',node_id,'revisionId',id,'base',
    jsonb_build_object('title',title,'description',description,'type',node_type,'criteria',mastery_criteria)) as proof
  from public.knowledge_node_revisions
)
select 'proofs=' || jsonb_agg(jsonb_build_object(
  'position',l.position_key,'decision',l.decision,'reason',l.reason,'target',l.target_revision_id,
  'proof',jsonb_build_object('positionKey',a.position_key,'nodeId',a.source_node_id,
    'revisionId',a.source_revision_id,'original',a.original_base,'retained',a.retained_base,
    'source',s.proof,'copyRevisionId',a.copy_revision_id,
    'copy',t.proof||jsonb_build_object('sourceRevisionId',c.revision_id))))::text
from audited_positions a join private.learning_point_migration_ledger l using(source_environment,position_key)
left join revisions s on s.id=a.source_revision_id
left join revisions t on t.id=a.copy_revision_id
left join private.class_point_copy_sources c on c.node_id=t.node_id;
rollback;
SQL
} | precheck | sed -n 's/^proofs=//p' | pnpm exec tsx scripts/plan-c/verify-mappings.ts
