import { open, readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function prepareLauncher(source, bundleDirectory, ports) {
  if (!isAbsolute(bundleDirectory)) throw new Error("Pass an absolute bundle directory.");
  if (ports && (ports.api === ports.gateway || ![ports.api, ports.gateway].every(port => Number.isInteger(port) && port >= 1024 && port <= 65535))) {
    throw new Error("Provide two distinct non-privileged release ports.");
  }
  function once(pattern, replacement, text) {
    const matches = [...text.matchAll(new RegExp(pattern.source, pattern.flags.replace("g", "") + "g"))];
    if (matches.length !== 1) throw new Error("Existing launcher layout differs: " + pattern.source);
    return text.replace(pattern, replacement);
  }
  const location = (file) => pathToFileURL(resolve(bundleDirectory, file)).href;
  let launcher = once(/(import\s*\{\s*localApiPlugin\s*\}\s*from\s*)["'][^"']+\/api-bundle\.mjs["']/, "$1" + JSON.stringify(location("api-bundle.mjs")), source);
  launcher = once(/(import\s*\{\s*createApiServer\s*\}\s*from\s*)["'][^"']+\/api-server\.mjs["']/, "$1" + JSON.stringify(location("api-server.mjs")), launcher);
  launcher = once(/(process\.env\.NODE_COMPILE_CACHE\s*=\s*)["'][^"']+["']/, "$1" + JSON.stringify(resolve(bundleDirectory, "node-compile-cache")), launcher);
  launcher = once(/(process\.env\.EDUFLOW_TURN_RUNNER\s*=\s*)["'][^"']+["']/, "$1" + JSON.stringify(resolve(bundleDirectory, "turn-runner.cjs")), launcher);
  if (ports) {
    launcher = once(/(process\.env\.SUPABASE_URL\s*=\s*)["']http:\/\/127\.0\.0\.1:18467["']/, "$1" + JSON.stringify("http://127.0.0.1:" + ports.gateway), launcher);
    launcher = once(/(process\.env\.VITE_SUPABASE_URL\s*=\s*)["']http:\/\/127\.0\.0\.1:18466["']/, "$1" + JSON.stringify("http://127.0.0.1:" + ports.api), launcher);
    launcher = once(/\.listen\(18467,/, ".listen(" + ports.gateway + ",", launcher);
    launcher = once(/\.listen\(18466,/, ".listen(" + ports.api + ",", launcher);
    if (ports.isolatedKeys) {
      const keyDirectory = ports.isolatedKeys;
      if (!isAbsolute(keyDirectory)) throw new Error("Provide an absolute isolated key directory.");
      for (const name of ["anon-key", "service-key"]) {
        const keyFile = pathToFileURL(resolve(keyDirectory, name)).href;
        launcher = once(new RegExp('new URL\\(["\']' + name + '["\'],\\s*release\\)'), 'new URL(' + JSON.stringify(keyFile) + ')', launcher);
      }
      launcher = once(/(EDUFLOW_POSTGREST_LOOPBACK_URL\s*=\s*)["']http:\/\/127\.0\.0\.1:18461["']/, '$1"http://127.0.0.1:19461"', launcher);
      launcher = once(/(WORKFLOW_COMPILER_URL\s*=\s*)["']http:\/\/127\.0\.0\.1:18464["']/, '$1"http://127.0.0.1:19464"', launcher);
      launcher = once(/(port:\s*auth\s*\?\s*)18462\s*:\s*storage\s*\?\s*18465\s*:\s*18461/, (_match, prefix) => prefix + "19462 : storage ? 19465 : 19461", launcher);
    }
  }
  launcher = once(/(^process\.env\.SUPABASE_URL\s*=)/m,
    'process.env.EDUFLOW_BROWSER_RUNTIME = "1";\n$1', launcher);
  return launcher;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [source, destination, bundle, api, gateway, isolatedKeys] = process.argv.slice(2);
  const output = prepareLauncher(await readFile(source, "utf8"), bundle, api ? { api: Number(api), gateway: Number(gateway), isolatedKeys } : undefined);
  const file = await open(destination, "wx", 0o600);
  try { await file.writeFile(output); } finally { await file.close(); }
}
