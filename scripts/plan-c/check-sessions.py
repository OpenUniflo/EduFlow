"""Test real local logins in a disposable copy of the empty bootstrap database."""
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import time
from urllib.parse import quote
from urllib.request import build_opener, ProxyHandler, HTTPRedirectHandler
import uuid

import jwt

ROOT = Path(__file__).resolve().parents[2]
CONTAINER = "supabase_db_eduflow-plan-c-bootstrap"
NETWORK = "supabase_network_eduflow-plan-c-bootstrap"
DATABASE = "eduflow_session_" + uuid.uuid4().hex
SECRET = secrets.token_hex(48)
AUTH = "http://127.0.0.1:55467"
REST = "http://127.0.0.1:55468"


class LocalOnly(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


client = build_opener(ProxyHandler({}), LocalOnly())


def pg(*command, sql=None):
    return subprocess.check_output(
        ["docker", "exec", "-i", CONTAINER, "env", "PGUSER=supabase_admin",
         "PGHOST=/var/run/postgresql", *command], input=sql, text=True)


def seed():
    token = jwt.encode({"role": "service_role", "aud": "authenticated",
                        "exp": int(time.time()) + 360}, SECRET, algorithm="HS256")

    def request(path, payload):
        from urllib.request import Request
        req = Request(AUTH + path, data=json.dumps(payload).encode(), headers={
            "Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with client.open(req, timeout=10) as response:
            return json.load(response)

    ids = {key: str(uuid.uuid4()) for key in ("course", "room", "point", "shared_point")}
    sessions = {}
    for role in ("teacher", "student", "other", "stranger"):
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
    print("PASS four independent local Auth sessions", flush=True)
    pg("psql", "-X", "-d", DATABASE, "-v", "ON_ERROR_STOP=1", sql=f"""
      begin;
      insert into public.profiles(id,role) values
        ('{ids["teacher"]}','teacher'),('{ids["other"]}','teacher'),
        ('{ids["student"]}','student'),('{ids["stranger"]}','student')
        on conflict (id) do update set role=excluded.role;
      insert into public.teaching_classes(id,teacher_id,name)
        values('{ids["room"]}','{ids["teacher"]}','Sample class');
      insert into public.teaching_class_members(class_id,student_id)
        values('{ids["room"]}','{ids["student"]}');
      insert into public.courses(id,title,description,revision,author_user_id,class_scoped,lifecycle)
        values('{ids["course"]}','Sample course','','1','{ids["teacher"]}',true,'draft');
      commit;
    """)
    env = dict(os.environ, **ids, LOCAL_TOKEN=token, sessions=json.dumps(sessions),
               PLAN_C_SESSION_DB=DATABASE, NO_PROXY="localhost,127.0.0.1")
    subprocess.run(["pnpm", "exec", "tsx", "tests/fixtures/plan-c/session-flow.ts"],
                   cwd=ROOT, env=env, check=True, timeout=150)


def run(postgrest):
    info = json.loads(subprocess.check_output(["docker", "inspect", CONTAINER]))[0]
    pw = quote(dict(pair.split("=", 1) for pair in info["Config"]["Env"])["POSTGRES_PASSWORD"], safe="")
    if not any(port["HostPort"] == "54322" for port in info["NetworkSettings"]["Ports"]["5432/tcp"]):
        raise RuntimeError("Expected bootstrap on port 54322")
    env = dict(GOTRUE_API_HOST="0.0.0.0", GOTRUE_API_PORT="9999", API_EXTERNAL_URL=AUTH,
               GOTRUE_SITE_URL="http://127.0.0.1:5158", GOTRUE_DB_DRIVER="postgres",
               GOTRUE_DB_DATABASE_URL=f"postgres://supabase_auth_admin:{pw}@{CONTAINER}:5432/{DATABASE}?sslmode=disable",
               GOTRUE_JWT_SECRET=SECRET, GOTRUE_JWT_AUD="authenticated", GOTRUE_JWT_DEFAULT_GROUP_NAME="authenticated",
               GOTRUE_JWT_ADMIN_ROLES="service_role", GOTRUE_EXTERNAL_EMAIL_ENABLED="true",
               GOTRUE_MAILER_AUTOCONFIRM="true", GOTRUE_DISABLE_SIGNUP="true")
    image = os.environ.get("PLAN_C_AUTH_IMAGE", "supabase/gotrue:v2.195.0")
    container = subprocess.check_output(
        ["docker", "run", "--pull=never", "--rm", "-d", "--network", NETWORK,
         "-p", "127.0.0.1:55467:9999", *[v for key in env for v in ("-e", key)], image],
        env={**os.environ, **env}, text=True).strip()
    try:
        rest_env = dict(PGRST_DB_URI=f"postgres://authenticator:{pw}@127.0.0.1:54322/{DATABASE}",
                        PGRST_DB_SCHEMAS="public", PGRST_DB_ANON_ROLE="anon", PGRST_JWT_SECRET=SECRET,
                        PGRST_SERVER_HOST="127.0.0.1", PGRST_SERVER_PORT="55468")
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
            seed()
        finally:
            rest.terminate()
            rest.wait(timeout=15)
    finally:
        subprocess.run(["docker", "stop", container], check=True, stdout=subprocess.DEVNULL)


if __name__ == "__main__":
    binary = shutil.which("postgrest")
    if not binary:
        raise SystemExit("Put local PostgREST on PATH")
    if pg("psql", "-XAt", "-d", "postgres", "-c",
          "select (select count(*) from auth.users)+(select count(*) from public.courses where author_user_id is not null)"
          "+(select count(*) from storage.objects)").strip() != "0":
        raise SystemExit("Requires an empty synthetic bootstrap")
    pg("createdb", "-T", "template0", DATABASE)
    try:
        pg("bash", "-s", DATABASE, sql="""set -euo pipefail
image=$(mktemp)
trap 'rm -f "$image"' EXIT
pg_dump -Fc --no-publications --no-subscriptions postgres >"$image"
pattern=' (SCHEMA|EXTENSION) - pgmq '
pg_restore -l "$image" | grep -E "$pattern" | pg_restore -L /dev/stdin --exit-on-error -d "$1" "$image"
psql -v ON_ERROR_STOP=1 -d "$1" -c "set role postgres;select pgmq.create('workflow_v2');"
pg_restore -l "$image" | grep -Ev "$pattern" | pg_restore -L /dev/stdin --exit-on-error -d "$1" "$image"
""")
        run(binary)
    finally:
        pg("dropdb", DATABASE)
