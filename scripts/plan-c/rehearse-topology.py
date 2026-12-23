"""Pipe the JSON array returned by legacy-topology.sql on stdin. Local rollback only."""
import json
import os
import subprocess
import sys
from pathlib import Path

here = Path(__file__).parent
instance = os.getenv("PLAN_C_LOCAL_INSTANCE", "")
if instance and not (instance.isascii() and instance.isdigit() and len(instance) <= 8):
    raise ValueError("Invalid local instance")
container = "supabase_db_eduflow-plan-c-bootstrap" + ("-" + instance if instance else "")
rows = json.load(sys.stdin)
fields = {"cohort", "course", "edition", "chapter", "point", "tasks"}
if not isinstance(rows, list) or not rows or any(
    not isinstance(row, dict)
    or row.keys() != fields | {"reviewed"}
    or row["reviewed"] is not True
    or any(type(row[key]) is not int or row[key] <= 0 for key in fields)
    for row in rows
):
    sys.exit("Expected reconciled, anonymous legacy positions")

setup = """
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $$ begin
  if exists(select from auth.users) or exists(select from private.learning_point_migration_ledger)
    then raise exception 'An empty local bootstrap is required'; end if;
end $$;
create temp table audited_positions on commit drop as
with positions as (
  select * from jsonb_to_recordset($rows$%s$rows$::jsonb)
    as item(cohort int,course int,edition int,chapter int,point int,tasks int)
)
select 'local'::text as source_environment,
  jsonb_build_array('class',cohort,course,edition,'coverage',chapter,point)::text as position_key,
  'sample-'||point as source_node_id,null::text as source_revision_id,
  null::text as copy_revision_id,null::jsonb as original_base,null::jsonb as retained_base,
  encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') as snapshot_digest,
  (select gen_random_uuid()) as batch_id
from positions p;
""" % json.dumps(rows)
stage = (here / "stage-mappings.sql").read_text()
replay = (here / "replay-ledger.sql").read_text()
sql = setup + stage + replay + """
create temp table original as table private.learning_point_migration_ledger;
drop table pg_temp.batch;
update audited_positions set batch_id=gen_random_uuid();
""" + stage + replay + """
do $$ begin
 if (select count(*) from private.learning_point_migration_ledger)<>(select count(*) from audited_positions)
   or exists(table original except table private.learning_point_migration_ledger)
   or exists(select from private.learning_point_migration_ledger where
      decision<>'review' or reason is distinct from 'unverified-source' or target_revision_id is not null)
   or exists(select from public.class_course_access)
   or exists(select from public.user_knowledge_states)
   then raise exception 'Unexpected decision, grant, progress or retry'; end if;
end $$;
rollback;
"""
subprocess.run(
    ["docker", "exec", "-i", container,
     "psql", "-U", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"],
    input=sql, text=True, check=True,
)
print(f"Verified {len(rows)} anonymous placements, replay unchanged, transaction rolled back")
