import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const materialKey = (courseId, materialId) => JSON.stringify([courseId, materialId]);
const digest = (value) => createHash("sha256").update(value).digest("hex");

async function download(url, expectedType) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  const successful = response.ok && (!expectedType || response.headers.get("content-type")?.includes(expectedType));
  if (!successful) throw new Error(`Published catalog download failed: ${url.pathname} (HTTP ${response.status})`);
  return response;
}

async function restoreH5pPackage(storagePath, docker, container, bucketRoot) {
  const prefix = "/storage/v1/object/public/micro-h5p/";
  const packagePath = storagePath.startsWith(prefix) ? storagePath.slice(prefix.length) : "";
  if (!/^[a-zA-Z0-9_-]+\/[1-9][0-9]*$/.test(packagePath)) throw new Error("Invalid published H5P package path");
  if (!docker || !container || !bucketRoot) throw new Error("Published H5P assets require a configured Storage volume.");
  const temporary = await mkdtemp(join(tmpdir(), "eduflow-h5p-"));
  const base = resolve(temporary, "objects");
  try {
    execFileSync("docker", ["--host", docker, "cp", container + ":" + resolve(bucketRoot, packagePath), base]);
    const contents = new Map();
    for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const parent = entry.parentPath ?? entry.path;
      const key = parent.slice(base.length + 1);
      if (!key || key.split("/").some(part => !part || part === "." || part === "..") ||
          !/^[0-9a-f-]{36}$/.test(entry.name) || contents.has(key)) throw new Error("Ambiguous H5P storage object.");
      contents.set(key, await readFile(join(parent, entry.name)));
    }
    if (!contents.has("h5p.json") || !contents.has("content/content.json")) throw new Error("An H5P package is incomplete.");
    return contents;
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

export async function buildCatalog(root, origin, fileBase = "/published") {
  const base = new URL(origin);
  if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/") {
    throw new Error("Published catalog source must be the HTTPS origin of the public EduFlow site.");
  }
  if (!/^\/(?:published(?:\/catalog-[0-9a-f-]+)?|assets\/student-[\w-]+\/published)$/.test(fileBase)) throw new Error("Invalid public asset path");
  const json = async (path) => (await download(new URL(path, base), "application/json")).json();
  const [knowledge, courses, micro] = await Promise.all([json("/api/knowledge"), json("/api/courses"), json("/api/micro")]);
  if (knowledge.profile || !knowledge.graph?.nodes?.length || knowledge.graph.nodes.some((node) => node.scope !== "global" || node.status !== "active") ||
    !Array.isArray(courses.courses) || !courses.courses.length ||
    courses.courses.some(({ course }) => course.lifecycle !== "published" || course.courseType === "personal" || course.ownerUserId) ||
    !Array.isArray(micro.paths) || micro.paths.some((path) => path.status !== "published") ||
    micro.pathProgress?.length || micro.unitProgress?.length) {
    throw new Error("The anonymous catalog returned non-public or incomplete data.");
  }
  const assets = resolve(root, "files");
  await mkdir(assets, { recursive: true });
  const materials = {};
  const fallbackContainer = process.env.EDUFLOW_CATALOG_STORAGE_CONTAINER;
  const fallbackRoot = process.env.EDUFLOW_CATALOG_STORAGE_ROOT;
  const fallbackDocker = process.env.EDUFLOW_CATALOG_DOCKER_SOCKET;
  function publishedStorageFile(pathname) {
    const storagePrefix = "/storage/v1/object/sign/course-materials/";
    const parts = pathname.slice(pathname.indexOf(storagePrefix) + storagePrefix.length).split("/").map(decodeURIComponent);
    if (parts[0] !== "shared" || parts.some(part => !part || part === "." || part === ".." || /[\/\\\0]/.test(part))) {
      throw new Error("Invalid published attachment object name.");
    }
    // A production restore may keep the original file-backed Storage volume
    // available separately from the public gateway. Use an unambiguous version.
    if (!fallbackContainer || !fallbackRoot || !fallbackDocker) throw new Error("The published attachment gateway is unavailable.");
    const file = resolve(fallbackRoot, ...parts);
    return execFileSync("docker", ["--host", fallbackDocker, "exec", fallbackContainer, "sh", "-c",
      'set -eu; match=""; for file in "$1"/*; do [ -f "$file" ] || continue; [ -z "$match" ] || exit 41; match="$file"; done; [ -n "$match" ]; cat -- "$match"',
      "published-file", file], { maxBuffer: 55 * 1024 * 1024 });
  }

  for (const { course, materials: courseMaterials } of courses.courses) {
    for (const material of courseMaterials ?? []) {
      if (material.type !== "pdf" && material.materialType !== "pdf") continue;
      const query = new URLSearchParams({ courseId: course.id, materialId: material.id });
      const { sourceUrl } = await json("/api/materials?" + query);
      const signed = new URL(sourceUrl, base);
      const storagePrefix = "/storage/v1/object/sign/course-materials/";
      const storagePath = signed.pathname.indexOf(storagePrefix);
      if (storagePath < 0) throw new Error("Unexpected public course PDF storage path.");
      const publicOriginUrl = new URL(signed.pathname.slice(storagePath) + signed.search, base);
      let file;
      try {
        const response = await download(publicOriginUrl);
        file = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        if (!fallbackContainer || !fallbackRoot || !fallbackDocker) throw error;
        file = publishedStorageFile(publicOriginUrl.pathname);
      }
      if (!file.subarray(0, 8).includes(Buffer.from("%PDF-"))) throw new Error("A published course attachment is not a PDF.");
      const name = digest(file) + ".pdf";
      await writeFile(resolve(assets, name), file);
      materials[materialKey(course.id, material.id)] = `${fileBase}/files/${name}`;
    }
  }
  const h5p = {};
  const h5pPackages = new Map();
  for (const path of micro.paths) for (const unit of path.units) for (const step of unit.steps) {
    const interaction = step.interaction;
    if (interaction?.type !== "h5p") continue;
    const { contentRef } = interaction;
    let descriptor = h5pPackages.get(contentRef);
    if (!descriptor) {
      const response = await fetch(new URL("/api/micro", base), {
        method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ action: "resolve-h5p", pathId: path.id, unitId: unit.id, stepId: step.id, contentRef }),
      });
      if (!response.ok) throw new Error("Published H5P metadata could not be read.");
      const meta = await response.json();
      if (meta.id !== contentRef) throw new Error("Published H5P metadata does not match the course step.");
      const files = await restoreH5pPackage(new URL(meta.contentUrl).pathname, fallbackDocker, fallbackContainer,
        fallbackRoot && resolve(fallbackRoot, "../micro-h5p"));
      const fingerprint = digest(JSON.stringify([...files].map(([name, value]) => [name, digest(value)]).sort(([a], [b]) => a.localeCompare(b))));
      for (const [relative, bytes] of files) {
        const destination = resolve(root, "h5p", fingerprint, relative);
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, bytes);
      }
      descriptor = {
        id: meta.id, title: meta.title, contentType: meta.contentType, libraryName: meta.libraryName,
        libraryVersion: meta.libraryVersion, completionPolicy: meta.completionPolicy, contentUrl: `${fileBase}/h5p/${fingerprint}`,
      };
      h5pPackages.set(contentRef, descriptor);
    }
    h5p[JSON.stringify([path.id, unit.id, step.id, contentRef])] = descriptor;
  }
  const files = {};
  for (const [name, payload] of Object.entries({ knowledge, courses, micro })) {
    const serialized = JSON.stringify(payload);
    const filename = `${name}-${digest(serialized)}.json`;
    await writeFile(resolve(root, filename), serialized);
    files[name] = `${fileBase}/${filename}`;
  }
  const manifest = { version: digest(JSON.stringify({ files, materials, h5p })), files, materials, h5p };
  await writeFile(resolve(root, "manifest.json"), JSON.stringify(manifest));
  console.log(`Published ${courses.courses.length} courses, ${knowledge.graph.nodes.length} knowledge nodes and ${Object.keys(materials).length} PDFs and ${h5pPackages.size} H5P packages.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildCatalog(process.argv[2], process.argv[3], process.argv[4]);
}
