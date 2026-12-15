import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { buildCatalog } from "../publish-catalog.mjs";

const [publicationRoot, retiredRoot, sourceOrigin] = process.argv.slice(2);
if (!publicationRoot || !retiredRoot || !sourceOrigin || !isAbsolute(publicationRoot) || !isAbsolute(retiredRoot)) {
  throw new Error("Pass absolute publication and retirement directories and the canonical HTTPS site.");
}
const id = "catalog-" + randomUUID();
const directory = resolve(publicationRoot, id);
const stable = resolve(publicationRoot, "manifest.json");
const temporary = resolve(publicationRoot, "." + id + ".json");
await mkdir(retiredRoot, { recursive: true, mode: 0o700 });
const previous = await readFile(stable, "utf8").then(JSON.parse).catch(() => null);
const previousFolder = /^\/published\/(catalog-[0-9a-f-]+)\//.exec(previous?.files?.knowledge ?? "")?.[1];
await buildCatalog(directory, sourceOrigin, "/published/" + id);
const file = await open(temporary, "wx", 0o644);
try {
  await file.writeFile(await readFile(resolve(directory, "manifest.json")));
  await file.sync();
} finally { await file.close(); }
try {
  await rename(temporary, stable);
} catch (error) {
  await unlink(temporary).catch(() => undefined);
  throw error;
}
if (previousFolder && previousFolder !== id) {
  await rename(resolve(publicationRoot, previousFolder), resolve(retiredRoot, previousFolder)).catch((error) => {
    if (error.code !== "ENOENT") console.error("Unable to retire the superseded public catalog version", error.code);
  });
}
