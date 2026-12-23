// Build a disposable Local Supabase project. Never modify a linked worktree or applied history.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const source = new URL("../../supabase/", import.meta.url);
const supplement = "20260909103010_teaching_pattern_library_v1.sql";
const digest = "1e8ae6a97cf3a8cee2cddeee4fdcfa073c34ff1162277457d093fabecea12e32";

export function bootstrapSql(name, sql) {
  if (name !== supplement) return sql;
  if (createHash("sha256").update(sql).digest("hex") !== digest) {
    throw new Error("Unexpected historical migration. Review the empty database guard.");
  }
  const guard = "if not exists(select 1 from material_segments where course_id='cds525-deep-learning'";
  if (sql.split(guard).length !== 2) throw new Error("Missing source supplement");
  return sql.replace(guard, `-- The initial course slice contains neither the lecture nor its target node.
if not exists(select 1 from materials where course_id='cds525-deep-learning' and id='cds525-mat-l03')
and not exists(select 1 from knowledge_nodes where id='CDS525-K021')
then return; end if;
${guard}`);
}

export async function prepareLocalBootstrap({ upgrade = false, instance = "" } = {}) {
  if (typeof instance !== "string" || (instance && !/^[0-9]{1,8}$/.test(instance))) {
    throw new Error("Invalid local instance");
  }
  const workdir = await mkdtemp(join(tmpdir(), "eduflow-local-"));
  const dest = join(workdir, "supabase");
  await mkdir(join(dest, "migrations"), { recursive: true });
  let config = (await readFile(new URL("config.toml", source), "utf8"))
    .split(/^\[remotes\./m)[0]
    .replace(/^project_id = .*$/m, 'project_id = "eduflow-plan-c-bootstrap"');
  if (!config.includes('project_id = "eduflow-plan-c-bootstrap"') || /\[remotes/.test(config)) {
    throw new Error("Unsafe local project configuration");
  }
  const candidate = join(workdir, "candidate");
  if (upgrade) {
    config = config.replace("eduflow-plan-c-bootstrap", "eduflow-plan-c-upgrade")
      .replace(/^(\w*port = )5432(\d)$/gm, (_, prefix, digit) => prefix + "5632" + digit);
    await mkdir(candidate);
  }
  if (instance) {
    config = config.replace(/^(project_id = "eduflow-plan-c-\w+)"/m, `$1-${instance}"`)
      .replace(/^(\w*port = )5[46]32(\d)$/gm,
        (_, prefix, digit) => prefix + (upgrade ? "5832" : "5732") + digit);
  }
  await writeFile(join(dest, "config.toml"), config);
  await writeFile(join(dest, "seed.sql"), "-- No bootstrap data.\n");
  const files = await readdir(new URL("migrations/", source));
  if (!files.includes(supplement)) throw new Error("Missing historical migration");
  for (const name of files.filter(n => n.endsWith(".sql"))) {
    const sql = await readFile(new URL("migrations/" + name, source), "utf8");
    const folder = upgrade && name > "20261216001000_classwork_artifacts.sql"
      ? candidate : join(dest, "migrations");
    await writeFile(join(folder, name), bootstrapSql(name, sql));
  }
  return workdir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await prepareLocalBootstrap({
    upgrade: process.argv.includes("--upgrade"), instance: process.env.PLAN_C_LOCAL_INSTANCE,
  }));
}
