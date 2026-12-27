import { releaseCache, waitForRelease } from "../api/releaseClient";
import { readAccountData, updateAccountData } from "./accountStore";

type H5PResource = {
  id: string; title: string; contentType: string; libraryName: string;
  libraryVersion: string; contentUrl: string; completionPolicy: "completed" | "passed";
};
type CatalogManifest = { version: string; files: Record<"knowledge" | "courses" | "micro", string>; materials: Record<string, string>; h5p?: Record<string, H5PResource> };
type CatalogData = { manifest: CatalogManifest; knowledge: unknown; courses: unknown; micro: unknown };
let current: CatalogData | undefined;
let pending: Promise<CatalogData> | undefined;

export function materialCatalogKey(courseId: string, materialId: string) {
  return JSON.stringify([courseId, materialId]);
}

function catalogUrl(path: string) {
  if (!/^\/(?:published|assets\/student-[\w-]+\/published)\/[a-zA-Z0-9_./-]+$/.test(path) || path.includes("..")) {
    throw new Error("课程发布资源的地址无效。");
  }
  return path;
}

async function fetchJson<T>(path: string, signal: AbortSignal, cache: RequestCache): Promise<T> {
  await waitForRelease();
  const response = await fetch(catalogUrl(path), { signal, cache, credentials: "omit" });
  await waitForRelease();
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("课程发布数据暂时不可用。");
  }
  return response.json() as Promise<T>;
}

export function loadPublishedCatalog(): Promise<CatalogData> {
  if (!pending) pending = refreshPublishedCatalog().finally(() => { pending = undefined; });
  return pending;
}

async function refreshPublishedCatalog(): Promise<CatalogData> {
  await waitForRelease();
  const publicCache = releaseCache("@catalog");
  const cached = current ?? await readAccountData<CatalogData>(publicCache, "release").catch(() => undefined);
  try {
    const bootstrap = import.meta.env.VITE_EDUFLOW_CATALOG_BOOTSTRAP as string | undefined;
    const initialNavigation = performance.getEntriesByType("navigation")[0]?.name;
    const previewEntry = bootstrap?.replace(/published\/manifest\.json$/, "index.html");
    const preview = Boolean(previewEntry && (location.pathname === previewEntry ||
      (initialNavigation && new URL(initialNavigation).pathname === previewEntry)));
    const readBootstrap = (path: string) => fetchJson<CatalogManifest>(path, AbortSignal.timeout(15_000), "no-cache");
    const manifest = preview && bootstrap ? await readBootstrap(bootstrap)
      : await fetchJson<CatalogManifest>("/published/manifest.json", AbortSignal.timeout(10_000), "no-cache").catch(error => {
          if (!bootstrap) throw error;
          return readBootstrap(bootstrap);
        });
    if (!manifest.version || !manifest.files?.knowledge || !manifest.files.courses || !manifest.files.micro || !manifest.materials) {
      throw new Error("课程发布清单不完整。");
    }
    if (cached?.manifest.version === manifest.version) {
      current = cached;
      return cached;
    }
    const signal = AbortSignal.timeout(30_000);
    const [knowledge, courses, micro] = await Promise.all([
      fetchJson(manifest.files.knowledge, signal, "default"),
      fetchJson(manifest.files.courses, signal, "default"),
      fetchJson(manifest.files.micro, signal, "default"),
    ]);
    current = { manifest, knowledge, courses, micro };
    await updateAccountData<CatalogData>(publicCache, "release", () => current!).catch(() => undefined);
    return current;
  } catch (error) {
    await waitForRelease();
    if (!cached) throw error;
    current = cached;
    return cached;
  }
}

export function publishedMaterialUrl(courseId: string, materialId: string) {
  const path = current?.manifest.materials[materialCatalogKey(courseId, materialId)];
  return path ? catalogUrl(path) : undefined;
}

export function publishedH5p(pathId: string, unitId: string, stepId: string, contentRef: string): H5PResource | undefined {
  const descriptor = current?.manifest.h5p?.[JSON.stringify([pathId, unitId, stepId, contentRef])];
  return descriptor ? { ...descriptor, contentUrl: catalogUrl(descriptor.contentUrl) } : undefined;
}

export async function readPublishedPdf(path: string): Promise<Uint8Array | null> {
  await waitForRelease();
  const allowed = current && Object.values(current.manifest.materials).includes(path);
  if (!allowed) return null;
  const url = catalogUrl(path);
  const cache = typeof caches === "undefined" ? undefined : await caches.open(releaseCache("eduflow-published-pdfs")).catch(() => undefined);
  const cached = await cache?.match(url);
  await waitForRelease();
  if (cached) return new Uint8Array(await cached.arrayBuffer());
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(40_000) });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) throw new Error("已发布 PDF 暂不可用。");
  await waitForRelease();
  if (cache) void cache.put(url, response.clone()).catch(() => undefined);
  return new Uint8Array(await response.arrayBuffer());
}
