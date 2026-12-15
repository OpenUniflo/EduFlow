import { supabaseClient, supabaseUrl } from "@/shared/api/supabaseClient";
import { apiRequest } from "@/shared/api/apiClient";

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

export async function getMaterialSourceUrl(courseId: string, materialId: string) {
  if (browserFirstRelease) {
    await loadPublishedCatalog();
    const published = publishedMaterialUrl(courseId, materialId);
    if (published) return published;
  }
  const query = new URLSearchParams({ courseId, materialId });
  const result = await apiRequest<{ sourceUrl: string; expiresIn: number }>(`/api/materials?${query}`);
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
