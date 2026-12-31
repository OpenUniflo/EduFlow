import { supabaseClient, supabaseUrl } from "@/shared/api/supabaseClient";
import { ApiRequestError, apiRequest } from "@/shared/api/apiClient";

import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { browserFirstRelease } from "@/shared/browser/release";
import { loadPublishedCatalog, publishedMaterialUrl } from "@/shared/browser/publishedCatalog";

type MaterialMetadata = {
  courseId: string;
  materialId: string;
  order: number;
  title: string;
  description?: string;
  pageCount?: number;
  duration?: string;
  segments?: Array<Record<string, unknown>>;
};

export type MaterialVisit = { edition: string; actor: string | null; design: boolean };
type Access = { scope?: { actor: string | null; edition: string; materialId: string } };

async function requestMaterial<T extends Access>(courseId: string, materialId: string, visit?: MaterialVisit, verify = false, signal?: AbortSignal) {
  const query = new URLSearchParams({ courseId, materialId });
  if (visit) {
    query.set("edition", visit.edition);
    if (visit.design) query.set("design", "1");
  }
  if (verify) query.set("verify", "1");
  const result = await apiRequest<T>(`/api/materials?${query}`, { signal, cache: "no-store" });
  if (visit && (result.scope?.edition !== visit.edition || result.scope?.actor !== visit.actor ||
    result.scope?.materialId !== materialId || ((await supabaseClient.auth.getSession()).data.session?.user.id ?? null) !== visit.actor))
    throw new ApiRequestError("material_scope_changed", "当前账号或课件版本已变更，请重新打开。", 409);
  return result;
}

export async function verifyMaterialVisit(courseId: string, materialId: string, visit: MaterialVisit, signal: AbortSignal) {
  await requestMaterial(courseId, materialId, visit, true, signal);
}

export async function getMaterialSourceUrl(courseId: string, materialId: string, visit?: MaterialVisit) {
  // The offline manifest is keyed only by course/material. It cannot prove
  // that a versioned reader was assigned those bytes.
  if (browserFirstRelease && !coursePreviewEnabled && !visit) {
    await loadPublishedCatalog();
    const published = publishedMaterialUrl(courseId, materialId);
    if (published) return published;
  }
  const result = await requestMaterial<Access & { sourceUrl: string; expiresIn: number }>(courseId, materialId, visit);
  // The server may sign through an internal gateway. The browser reads the
  // identical signed object through its configured public Storage endpoint.
  const signed = new URL(result.sourceUrl, supabaseUrl);
  const storagePrefix = "/storage/v1/object/sign/course-materials/";
  const start = signed.pathname.indexOf(storagePrefix);
  if (start < 0) throw new Error("课件签名链接缺少课程材料路径。");
  return supabaseUrl.replace(/\/$/, "") + signed.pathname.slice(start) + signed.search;
}

export class ApiMaterialStorageService {
  async upload(file: File, metadata: MaterialMetadata) {
    const signed = await apiRequest<{ path: string; token: string }>("/api/materials", {
      method: "POST",
      body: JSON.stringify({ courseId: metadata.courseId, filename: file.name, contentType: file.type, size: file.size })
    });
    const upload = await supabaseClient.storage.from("course-materials").uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type });
    if (upload.error) throw upload.error;
    return apiRequest("/api/materials", {
      method: "PUT",
      body: JSON.stringify({ ...metadata, path: signed.path, contentType: file.type })
    });
  }
}
