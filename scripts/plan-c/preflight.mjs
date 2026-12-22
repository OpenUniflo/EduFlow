// Local metadata only. Never connect to the configured project or emit its URL.
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, {encoding:"utf8"}).trim();
const migrationDir = new URL("../../supabase/migrations/", import.meta.url);
const files = (await readdir(migrationDir)).filter(name => name.endsWith(".sql")).sort();
const digest = createHash("sha256");
const statements = { table: 0, function: 0, trigger: 0, policy: 0 };
const versions = new Set();
for (const name of files) {
  const version = name.match(/^(\d+)_/)?.[1];
  if (!version || versions.has(version)) throw new Error("Invalid migration sequence: " + name);
  versions.add(version);
  const sql = await readFile(new URL(name, migrationDir), "utf8");
  digest.update(name).update("\0").update(sql).update("\0");
  // Source inventory only. Includes historical definitions replaced by later migrations.
  for (const [, kind] of sql.matchAll(/^\s*create\s+(?:or\s+replace\s+)?(table|function|trigger|policy)\b/gim)) {
    statements[kind.toLowerCase()]++;
  }
}
const origin = url => {
  try { return new URL(url).origin; } catch { return null; }
};
const server = origin(process.env.SUPABASE_URL);
const browser = origin(process.env.VITE_SUPABASE_URL);
const config = await readFile(new URL("../../supabase/config.toml", import.meta.url), "utf8");
const previewId = config.match(/\[remotes\.preview\]\s*project_id\s*=\s*"([a-z0-9]+)"/)?.[1];
const matchesPreview = Boolean(previewId && server && browser === server && server === `https://${previewId}.supabase.co`);
const branch = git("branch", "--show-current");
console.log(JSON.stringify({
  branch, commit: git("rev-parse", "HEAD"),
  migrations: { count: files.length, latest: files.at(-1), sha256: digest.digest("hex"), statements },
  apiSourceFiles: (await readdir(new URL("../../api/", import.meta.url))).filter(name => name.endsWith(".ts")).sort(),
  matchingSupabaseOrigins: Boolean(server && browser && server === browser),
  matchesPreview,
  hostedIsolation: "unverified", hostedWrites: false,
}, null, 2));
if (!files.length || branch !== "prototype" || (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) && !matchesPreview) process.exitCode = 1;
