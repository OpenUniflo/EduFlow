"""Test real local logins in a disposable copy of the empty bootstrap database."""
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import subprocess
import time
from urllib.parse import quote
from urllib.request import build_opener, ProxyHandler, HTTPRedirectHandler
import uuid

import jwt

ROOT = Path(__file__).resolve().parents[2]
INSTANCE = os.getenv("PLAN_C_LOCAL_INSTANCE", "")
if INSTANCE and not (INSTANCE.isascii() and INSTANCE.isdigit() and len(INSTANCE) <= 8):
    raise ValueError("Invalid local instance")
PROJECT = "eduflow-plan-c-bootstrap" + ("-" + INSTANCE if INSTANCE else "")
CONTAINER = "supabase_db_" + PROJECT
NETWORK = "supabase_network_" + PROJECT
DB_PORT = "57322" if INSTANCE else "54322"
DATABASE = "eduflow_session_" + uuid.uuid4().hex
FIRST_RESTORE = "eduflow_session_" + uuid.uuid4().hex
SECOND_RESTORE = "eduflow_session_" + uuid.uuid4().hex
SECRET = secrets.token_hex(48)
# Wall-clock budget for the entire serial fixture, never a per-request timeout.
SESSION_BUDGET = 900
RESTORE_BUDGET = 180
# Keep the loopback services outside Linux's default ephemeral range.
# A PostgreSQL client connection can otherwise occupy a server port
# during the interval between two restore checks.
AUTH = "http://127.0.0.1:25467"
REST = "http://127.0.0.1:25468"


class LocalOnly(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


client = build_opener(ProxyHandler({}), LocalOnly())


def pg(*command, sql=None):
    return subprocess.check_output(
        ["docker", "exec", "-i", CONTAINER, "env", "PGUSER=supabase_admin",
         "PGHOST=/var/run/postgresql", *command], input=sql, text=True)


def service_token(role):
    return jwt.encode({"role": role, **({"aud":"authenticated"} if role == "service_role" else {}),
                       "exp": int(time.time()) + SESSION_BUDGET + 60}, SECRET, algorithm="HS256")


def recovered_login(previous, credentials):
    # Verify the old session before creating new sessions against restored Auth.
    # Passwords never enter child process environments, reports or fixtures.
    from urllib.request import Request
    original = json.loads(previous["sessions"])
    student = previous["student"]
    with client.open(Request(AUTH + "/user", headers={"Authorization":"Bearer " + original[student]}), timeout=10) as response:
        if json.load(response)["id"] != student:
            raise RuntimeError("Original session identity changed")
    sessions = {}
    for name in original:
        owner = student if name == "second-login" else name
        request = Request(AUTH + "/token?grant_type=password", data=json.dumps(credentials[owner]).encode(),
                          headers={"Content-Type":"application/json"})
        with client.open(request, timeout=10) as response:
            login = json.load(response)
        token = login["access_token"]
        if login["user"]["id"] != owner or token in original.values() or token in sessions.values():
            raise RuntimeError("Expected independent recovered sessions")
        sessions[name] = token
    print("PASS original session plus fresh password logins",len(sessions))
    return dict(previous, LOCAL_TOKEN=service_token("service_role"), LOCAL_ANON=service_token("anon"),
                sessions=json.dumps(sessions))


def run_flow(env, timeout):
    # Stop tsx and its children as well as pnpm before tearing down the services.
    command = ["pnpm", "exec", "tsx", "tests/fixtures/plan-c/session-flow.ts"]
    with subprocess.Popen(command, cwd=ROOT, env=env, start_new_session=True) as flow:
        try:
            status = flow.wait(timeout=timeout)
        except BaseException:
            try:
                os.killpg(flow.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            raise
        if status:
            raise subprocess.CalledProcessError(status, command)


def seed():
    token = service_token("service_role")
    credentials = {}

    def request(path, payload):
        from urllib.request import Request
        req = Request(AUTH + path, data=json.dumps(payload).encode(), headers={
            "Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with client.open(req, timeout=10) as response:
            return json.load(response)

    ids = {key: str(uuid.uuid4()) for key in ("course", "room", "point", "shared_point", "recovery_course")}
    sessions = {}
    for role in ("teacher", "student", "other", "stranger", "untouched", "submitted", "returned"):
        payload = {"email": f"sample-{uuid.uuid4()}@example.invalid",
                   "password": secrets.token_hex(18)}
        account = request("/admin/users", dict(**payload, email_confirm=True))
        session = request("/token?grant_type=password", payload)
        if session["user"].get("role") != "authenticated":
            raise RuntimeError("Local login missing authenticated role")
        if session["user"]["id"] != account["id"]:
            raise RuntimeError("Wrong test session")
        ids[role] = str(uuid.UUID(account["id"]))
        sessions[ids[role]] = session["access_token"]
        credentials[ids[role]] = payload
        if role == "student":
            second = request("/token?grant_type=password", payload)
            if second["user"]["id"] != ids[role] or second["access_token"] == session["access_token"]:
                raise RuntimeError("Expected a distinct session for the same learner")
            sessions["second-login"] = second["access_token"]
    print("PASS seven local accounts including a second learner session", flush=True)
    pg("psql", "-X", "-d", DATABASE, "-v", "ON_ERROR_STOP=1", sql=f"""
      begin;
      -- Fresh historical migrations contain an ownerless H5P example but
      -- no Storage objects. Keep it out of this disposable catalog rehearsal.
      update public.courses set lifecycle='draft' where author_user_id is null and id in (
        select p.course_id from public.micro_learning_paths p
        join public.micro_units u on u.path_id=p.id join public.micro_steps s on s.unit_id=u.id
        where s.interaction->>'type'='h5p' and not exists(select from storage.objects)
      );
      insert into public.profiles(id,role) values
        ('{ids["teacher"]}','teacher'),('{ids["other"]}','teacher'),
        ('{ids["student"]}','student'),('{ids["stranger"]}','student'),
        ('{ids["untouched"]}','student'),('{ids["submitted"]}','student'),('{ids["returned"]}','student')
        on conflict (id) do update set role=excluded.role;
      insert into public.teaching_classes(id,teacher_id,name)
        values('{ids["room"]}','{ids["teacher"]}','Sample class');
      insert into public.teaching_class_members(class_id,student_id)
        values('{ids["room"]}','{ids["student"]}');
      insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
        values('{ids["course"]}','Sample course','','1','{ids["teacher"]}',true,'draft');
      commit;
    """)
    anon = service_token("anon")
    env = dict(os.environ, **ids, LOCAL_TOKEN=token, LOCAL_ANON=anon, sessions=json.dumps(sessions),
               PLAN_C_SESSION_DB=DATABASE, NO_PROXY="localhost,127.0.0.1")
    env.pop("PLAN_C_RECOVERED_HISTORY", None)
    run_flow(env, SESSION_BUDGET)
    return env, credentials


def run(postgrest, database, check):
    info = json.loads(subprocess.check_output(["docker", "inspect", CONTAINER]))[0]
    pw = quote(dict(pair.split("=", 1) for pair in info["Config"]["Env"])["POSTGRES_PASSWORD"], safe="")
    if not any(port["HostPort"] == DB_PORT for port in info["NetworkSettings"]["Ports"]["5432/tcp"]):
        raise RuntimeError(f"Expected bootstrap on port {DB_PORT}")
    env = dict(GOTRUE_API_HOST="0.0.0.0", GOTRUE_API_PORT="9999", API_EXTERNAL_URL=AUTH,
               GOTRUE_SITE_URL="http://127.0.0.1:5158", GOTRUE_DB_DRIVER="postgres",
               GOTRUE_DB_DATABASE_URL=f"postgres://supabase_auth_admin:{pw}@{CONTAINER}:5432/{database}?sslmode=disable",
               GOTRUE_JWT_SECRET=SECRET, GOTRUE_JWT_AUD="authenticated", GOTRUE_JWT_DEFAULT_GROUP_NAME="authenticated",
               GOTRUE_JWT_ADMIN_ROLES="service_role", GOTRUE_EXTERNAL_EMAIL_ENABLED="true",
               GOTRUE_MAILER_AUTOCONFIRM="true", GOTRUE_DISABLE_SIGNUP="true")
    image = os.environ.get("PLAN_C_AUTH_IMAGE", "supabase/gotrue:v2.195.0")
    container = subprocess.check_output(
        ["docker", "run", "--pull=never", "--rm", "-d", "--network", NETWORK,
         "-p", "127.0.0.1:25467:9999", *[v for key in env for v in ("-e", key)], image],
        env={**os.environ, **env}, text=True).strip()
    try:
        rest_env = dict(PGRST_DB_URI=f"postgres://authenticator:{pw}@127.0.0.1:{DB_PORT}/{database}",
                        PGRST_DB_SCHEMAS="public", PGRST_DB_ANON_ROLE="anon", PGRST_JWT_SECRET=SECRET,
                        PGRST_SERVER_HOST="127.0.0.1", PGRST_SERVER_PORT="25468")
        rest = subprocess.Popen([postgrest], env=rest_env, stderr=subprocess.DEVNULL)
        try:
            for _ in range(40):
                time.sleep(.5)
                if rest.poll() is not None:
                    raise RuntimeError("Local REST service stopped")
                try:
                    for url in (AUTH + "/health", REST + "/"):
                        with client.open(url, timeout=2):
                            pass
                    break
                except OSError:
                    continue
            else:
                raise RuntimeError("Test services not ready")
            return check()
        finally:
            rest.terminate()
            rest.wait(timeout=15)
    finally:
        subprocess.run(["docker", "stop", container], check=True, stdout=subprocess.DEVNULL)


def copy_database(source, target):
    # Local synthetic databases only. No URL or database name is accepted from the caller's environment.
    if (source, target) not in {("postgres", DATABASE), (DATABASE, FIRST_RESTORE), (FIRST_RESTORE, SECOND_RESTORE)}:
        raise ValueError("Unexpected database")
    if read(source, "select string_agg(queue_name,',') from pgmq.list_queues()") != "workflow_v2":
        raise RuntimeError("Unexpected queue inventory")
    if read(source, "select (select count(*) from pgmq.q_workflow_v2)+(select count(*) from pgmq.a_workflow_v2)") != "0":
        raise RuntimeError("Rehearsal cannot replay queued or archived work")
    transfer = (ROOT / "scripts/plan-c/restore-pgmq.sh").read_text()
    pg("bash", "-s", target, source, sql=transfer + """set -euo pipefail
export PGOPTIONS="-c lock_timeout=3s -c statement_timeout=60s"
image=$(mktemp)
trap 'rm -f "$image"' EXIT
dump_local "$2" "$image"
restore_local "$1" "$image" "${pgmq_proofs[$image]}"
""")
    # Native pgmq installs as postgres and needs CREATE on the empty database.
    # Return the copy to the local administrator before any sessions can start.
    read(target, f'alter database "{target}" owner to supabase_admin')
    if read(target, "select datdba=current_user::regrole and datacl is null "
                    "from pg_database where datname=current_database()") != "t":
        raise RuntimeError("Unexpected restored database owner or privileges")
    contract = (ROOT / "scripts/plan-c/check-client-writes.sql").read_text()
    if not contract.strip() or read(target, contract):
        raise RuntimeError("Restored client writes differ from contract")


def read(database, sql):
    return pg("psql", "-XqAt", "-d", database, "-v", "ON_ERROR_STOP=1", sql=sql).strip()


def write_watermark(*, sealed=True):
    # The two HTTP services are down. Observe from outside the source so even
    # our own probes cannot mask live sessions or run after the final seal.
    return read("postgres", f"""
      select d.oid,s.stats_reset,s.tup_inserted,s.tup_updated,s.tup_deleted
      from pg_database d join pg_stat_database s on s.datid=d.oid
      where d.datname='{DATABASE}' and d.datdba=current_user::regrole
        and d.datallowconn={'false' if sealed else 'true'} and d.datconnlimit=0
        and current_setting('track_counts')::boolean
        and not exists(select from pg_stat_activity where datid=d.oid)
        and not exists(select from pg_prepared_xacts where database=d.datname);
    """)


def stop_session_writers(created_source_oid):
    # Only the new, randomly named test database may be closed. The local
    # superuser can still inspect and dump it, but HTTP roles cannot connect.
    if not created_source_oid.isdigit() or read(DATABASE, """
      select oid from pg_database where datname=current_database()
        and datdba=current_user::regrole and (select rolsuper from pg_roles where rolname=current_user)
    """) != created_source_oid:
        raise RuntimeError("Unexpected session source")
    read("postgres", f'alter database "{DATABASE}" connection limit 0')
    watermark = write_watermark(sealed=False)
    pending = read(DATABASE, """
      select exists(select from pgmq.q_workflow_v2)
          or exists(select from pgmq.a_workflow_v2)
          or exists(select from public.workflow_run_jobs)
          or exists(select from public.workflow_live_runs where status in ('queued','running'))
          or exists(select from public.assignment_ai_evaluations where status='running')
          or exists(select from public.workflow_run_evaluations where status in ('queued','running'))
          or exists(select from public.material_parsing_jobs where status in ('pending','running'))
          or exists(select from storage.s3_multipart_uploads);
    """)
    if not watermark or pending != "f":
        return None
    print("Session writers stopped, queues empty, pre-backup watermark", watermark)
    return watermark


def verify_restore(binary, session, credentials, source=DATABASE, previous=None, cutoff=None):
    if source != (DATABASE if previous is None else FIRST_RESTORE):
        raise ValueError("Unexpected session database")
    # Both HTTP services have stopped. Compare the full logical contents before
    # reopening Auth, which can legitimately update session metadata.
    fingerprint = r"""
select format('select %L,count(*),md5(coalesce(string_agg(to_jsonb(r)::text, '''' order by to_jsonb(r)::text),'''')) from %I.%I r',
  schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname in ('auth','public','private','supabase_migrations')
order by schemaname,tablename
\gexec
"""
    report = (ROOT / "scripts/plan-c/reconcile.sql").read_text()
    micro = (ROOT / "scripts/plan-c/check-micro.sql").read_text()
    micro_before = read(source, micro)
    # Every generated class path has a frozen position. Several editions
    # deliberately reuse a path, so counting pinned steps would overstate it.
    class_count = int(read(source, """
      select count(*) from public.micro_learning_paths
      where class_edition and status='published' and mode='learn' and scope='course';
    """))
    if (class_count < 3 or f"class-position|{class_count}" not in micro_before.splitlines()
            or "review-class-location|" in micro_before):
        raise RuntimeError("Issued Micro path placement mismatch")
    sequence_state = r"""
      select format('select %L,last_value,is_called from %I.%I',schemaname||'.'||sequencename,
                    schemaname,sequencename)
      from pg_sequences where schemaname in ('public','private','workflow_archive','workflow_memory',
                    'workflow_private','workflow_checkpoints','pgmq','storage','auth','supabase_migrations')
      order by schemaname,sequencename
      \gexec
    """
    baseline = read(source, fingerprint), read(source, report), read(source, sequence_state)
    if not all(baseline):
        raise RuntimeError("Missing source inventory")
    counts = json.loads(baseline[1])
    if any((counts["class"]["invalid"], counts["outputs"]["invalid"],
            counts["evaluationMismatch"], counts["invalidReferences"])):
        raise RuntimeError("Cannot rehearse an inconsistent session ledger")
    if (counts["class"]["receipts"] < 5 or counts["class"]["withdrawn"] < 1
            or counts["platform"]["withdrawn"] < 1 or counts["references"] < 2
            or counts["outputs"]["versions"] < 6 or counts["evaluations"] < 1):
        raise RuntimeError("Session ledger missing required history")
    print("PASS verified session inventory", counts["class"]["receipts"], "receipts,",
          counts["platform"]["attempts"], "attempts,", counts["outputs"]["versions"], "outputs,",
          counts["references"], "pinned inputs")
    # Only generated session fixtures are read. Never print receipt bodies or login tokens.
    receipts = read(source, """
      select json_agg(json_build_object('id',s.id,'owner',d.student_id,'created_at',s.created_at,'status',s.status,
        'feedback',s.feedback,'review',to_jsonb(l),'release',d.release_id,
        'reviewed',s.reviewed_at,'withdrawn_at',withdrawn_at,'response',artifact->'response',
        'runs',s.runs,'artifact',case when artifact->>'version'='1' then artifact end)
        order by s.created_at,s.id) from public.class_task_submissions s
        join public.class_task_deliveries d on d.id=s.delivery_id
        left join private.class_review_log l on l.submission_id=s.id;
    """)
    inventory = json.loads(receipts)
    if previous is not None:
        old = {row["id"]: row for row in previous}
        if {row["id"]: row for row in inventory if row["id"] in old} != old:
            raise RuntimeError("Earlier receipts changed during resumed writes")
        added = [row for row in inventory if row["id"] not in old]
        if len(added) != 2 or {(r["status"], r["feedback"], bool(r["withdrawn_at"])) for r in added} != {
            ("needs_revision", "Please revise", False), ("accepted", "Reviewed again", True)
        }:
            raise RuntimeError("Unexpected receipt delta after reopening")
        for row in added:
            review = row["review"] or {}
            if (row["owner"] != session["student"] or review.get("reviewer_id") != session["teacher"]
                    or review.get("release_id") != row["release"] or review.get("decision") != row["status"]
                    or review.get("feedback") != row["feedback"] or review.get("reviewed_at") != row["reviewed"]):
                raise RuntimeError("Review attribution differs from the resumed submission")

    def check_history(recovered):
        history = read(recovered, """
          select json_build_object('course',a.course_id,'attempt',a.id,'attachment',(
            select json_build_object('attemptId',f.id,'assignmentId',f.assignment_id,
              'file',f.response->'attachmentSourceIds'->>0) from public.learning_attempts f
            where f.course_id=a.course_id and f.user_id=a.user_id
            and f.withdrawn_at is null and jsonb_array_length(f.response->'attachmentSourceIds')>0))
          from private.platform_submission_inputs i join public.learning_attempts a on a.id=i.attempt_id
          where i.input='joined';
        """)
        restored = dict(json.loads(history), receipts=inventory, resume=previous is None)
        env = dict(session, PLAN_C_SESSION_DB=recovered, PLAN_C_RECOVERED_HISTORY=json.dumps(restored))

        def check():
            fresh = recovered_login(env, credentials)
            run_flow(fresh, RESTORE_BUDGET)
            return fresh

        return run(binary, recovered, check)

    # The first restore received the two deliberate writes. A second login
    # on that target must still verify both receipts and all earlier history.
    if previous is not None and source == FIRST_RESTORE and cutoff and write_watermark() == cutoff:
        run_started = time.monotonic()
        check_history(source)
        if write_watermark() != cutoff:
            raise RuntimeError("Source changed during the resumed history check")
        print("PASS A10 fresh login and exact two-receipt delta on first restore",
              "read_ms=", round((time.monotonic() - run_started) * 1000))
        print("Second copy not required: sealed source watermark unchanged", cutoff)
        return
    recovered = FIRST_RESTORE if previous is None else SECOND_RESTORE
    pg("createdb", "-T", "template0", "-O", "postgres", recovered)
    try:
        started = time.monotonic()
        copy_database(source, recovered)
        elapsed = round((time.monotonic() - started) * 1000)
        if previous is None:
            if (read(source, fingerprint), read(source, report), read(source, sequence_state)) != baseline:
                raise RuntimeError("Session source changed during backup")
            read("postgres", f'alter database "{DATABASE}" allow_connections false')
            if not cutoff or write_watermark() != cutoff:
                cutoff = None
                print("No stable source watermark: retaining the second restore")
        restored_tables = read(recovered, fingerprint)
        def tables(raw):
            return {line.split("|")[0]: line.split("|")[1:] for line in raw.splitlines()}
        left, right = tables(baseline[0]), tables(restored_tables)
        changes = [name for name in sorted(left.keys() | right.keys()) if left.get(name) != right.get(name)]
        print("RESTORE",json.dumps({"tables":len(left),"changed":changes,"counts":counts,
                                    "bytes":int(read(recovered,"select pg_database_size(current_database())"))}))
        if changes or read(recovered, report) != baseline[1]:
            raise RuntimeError("Restored session database differs from the source")
        if read(recovered, micro) != micro_before:
            raise RuntimeError("Restored Micro inventory differs from the source")
        print("PASS restored Micro placement inventory", class_count, "distinct class paths")
        if read(recovered, sequence_state) != baseline[2]:
            raise RuntimeError("Restored sequences differ from the source")
        renewed = check_history(recovered)
        print("PASS recovered login and history", "dump_restore_ms=", elapsed,
              "through_api_check_ms=", round((time.monotonic() - started) * 1000))
        if previous is None:
            verify_restore(binary, renewed, credentials, recovered, inventory, cutoff)
        else:
            print("PASS A10 second recovery preserved earlier receipts, two new writes, reviews and withdrawal")
    finally:
        pg("dropdb", "--if-exists", recovered)


if __name__ == "__main__":
    if os.getenv("PLAN_C_HANDOVER") == "1" and any(os.getenv(k) == "1" for k in
            ("PLAN_C_THREE_SCOPES","PLAN_C_MAP_LOAD","PLAN_C_RESTORE_SESSIONS","PLAN_C_LIVE_EVALUATION")):
        raise SystemExit("Run the ownership transfer separately")
    if os.getenv("PLAN_C_THREE_SCOPES") == "1" and any(os.getenv(k) == "1" for k in
            ("PLAN_C_MAP_LOAD","PLAN_C_RESTORE_SESSIONS","PLAN_C_LIVE_EVALUATION")):
        raise SystemExit("Run the three-scope capture separately")
    binary = shutil.which("postgrest")
    if not binary:
        raise SystemExit("Put local PostgREST on PATH")
    if pg("psql", "-XAt", "-d", "postgres", "-c",
          "select (select count(*) from auth.users)+(select count(*) from public.courses where author_user_id is not null)"
          "+(select count(*) from storage.objects)").strip() != "0":
        raise SystemExit("Requires an empty synthetic bootstrap")
    if os.getenv("PLAN_C_MAP_LOAD") == "1" and os.getenv("PLAN_C_RESTORE_SESSIONS") == "1":
        raise SystemExit("Run the map load and history restore checks separately")
    pg("createdb", "-T", "template0", "-O", "postgres", DATABASE)
    try:
        created_source_oid = read(DATABASE, "select oid from pg_database where datname=current_database()")
        copy_database("postgres", DATABASE)
        session, credentials = run(binary, DATABASE, seed)
        if os.getenv("PLAN_C_RESTORE_SESSIONS") == "1":
            verify_restore(binary, session, credentials, cutoff=stop_session_writers(created_source_oid))
    finally:
        pg("dropdb", "--if-exists", DATABASE)
