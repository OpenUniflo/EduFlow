import { execFile } from "node:child_process";

let queued = false;
let active: Promise<void> | undefined;

export function schedulePublishedCatalogRefresh() {
  const script = process.env.EDUFLOW_CATALOG_PUBLISH_SCRIPT;
  const output = process.env.EDUFLOW_CATALOG_PUBLISH_DIRECTORY;
  const retired = process.env.EDUFLOW_CATALOG_RETIRED_DIRECTORY;
  const origin = process.env.EDUFLOW_CATALOG_SOURCE_ORIGIN;
  if (!script || !output || !retired || !origin) return;
  queued = true;
  if (active) return;
  const run = async () => {
    while (queued) {
      queued = false;
      await new Promise<void>(resolve => {
        execFile(process.execPath, [script, output, retired, origin], { timeout: 480_000 }, error => {
          if (error) console.error("Published catalog refresh failed", error.code ?? error.name);
          resolve();
        });
      });
    }
  };
  active = run().finally(() => { active = undefined; });
}
