import type { SupabaseClient } from "@supabase/supabase-js";
import { courseAuthor } from "./courseAuthoringScope.js";
import { ApiError } from "./http.js";
import { platformEditions } from "./platformEdition.js";
import { planCPreview } from "./planCPreview.js";
import { dataOrThrow } from "./query.js";
import { createServerSupabase } from "./supabase.js";

export const missingMaterial = () => new ApiError(404, "material_source_not_found", "无法访问这份课件的原件，请重新选择。");

export function courseObjectPath(courseId: string, path: unknown): path is string {
  if (typeof path !== "string" || path.normalize("NFC") !== path || /[\\%?#\p{C}]/u.test(path)) return false;
  const parts = path.split("/");
  return parts.length >= 3 && parts[0] === "shared" && parts[1] === courseId &&
    parts.every(part => part && part.trim() === part && part !== "." && part !== "..");
}

type Address = { courseId: string; materialId: string; edition?: string; design: boolean };
type Source = { revision?: string; frozen: boolean; path: unknown; kind: unknown; created?: unknown; pages?: unknown };

async function readSource(client: SupabaseClient, actor: string | undefined, address: Address): Promise<Source> {
  const { courseId, materialId, edition, design } = address;
  let revision: string | undefined;
  if (planCPreview()) {
    // Establish the current reader's RLS scope before accessing any edition.
    const result = await client.from("courses").select("id,course_type,owner_user_id,revision,lifecycle,class_scoped")
      .eq("id", courseId).maybeSingle();
    const course = dataOrThrow(result.data, result.error, "Read material course");
    if (!course || course.id !== courseId || course.class_scoped !== false) throw missingMaterial();
    revision = course.revision;
    if (course.course_type === "personal") {
      if (!actor || course.owner_user_id !== actor || course.lifecycle !== "published") throw missingMaterial();
    } else if (course.course_type !== "standard") throw missingMaterial();
    else if (design) {
      const author = actor && await courseAuthor(createServerSupabase(), actor, courseId);
      if (!author || author.class_scoped || author.revision !== revision) throw missingMaterial();
    } else {
      if (course.lifecycle !== "published") throw missingMaterial();
      const selected = (await platformEditions(createServerSupabase(), actor, [courseId])).get(courseId);
      if (selected) {
        if (edition !== undefined && selected.revision !== edition) throw missingMaterial();
        const matches = Array.isArray(selected.content.materials)
          ? selected.content.materials.filter(row => row?.course_id === courseId && row.id === materialId) : [];
        if (matches.length !== 1) throw missingMaterial();
        const row = matches[0];
        return { revision: selected.revision, frozen: true, path: row.storage_path, kind: row.material_type,
          created: row.created_at, pages: row.page_count };
      }
    }
    if (!revision || (edition !== undefined && revision !== edition)) throw missingMaterial();
  } else if (edition !== undefined || design) throw missingMaterial();

  const material = await client.from("materials").select("storage_path,material_type,created_at,page_count")
    .eq("course_id", courseId).eq("id", materialId).maybeSingle();
  const row = dataOrThrow(material.data, material.error, "Material source lookup");
  if (!row) throw missingMaterial();
  return { revision, frozen: false, path: row.storage_path, kind: row.material_type, created: row.created_at, pages: row.page_count };
}

export async function materialAccess(client: SupabaseClient, actor: string | undefined, address: Address, verify: boolean) {
  const original = await readSource(client, actor, address);
  const scope = address.edition ? { actor: actor ?? null, edition: original.revision, materialId: address.materialId } : undefined;
  if (verify) {
    if (!scope) throw missingMaterial();
    return { scope };
  }
  if (original.kind !== "pdf" || typeof original.path !== "string" || !original.path) throw missingMaterial();
  let signer = client;
  if (original.frozen) {
    // Old paths are no longer in the live materials-backed Storage policy.
    // Only sign the selected immutable edition's own course-scoped object.
    if (!courseObjectPath(address.courseId, original.path)) throw missingMaterial();
    if (actor) signer = createServerSupabase();
    const result = await signer.from("materials").select("id,course_id,material_type,page_count,created_at")
      .eq("storage_path", original.path).maybeSingle();
    const current = dataOrThrow(result.data, result.error, "Check material object identity");
    if (current && (current.course_id !== address.courseId || current.id !== address.materialId ||
      current.material_type !== original.kind || current.page_count !== original.pages ||
      Date.parse(current.created_at) !== Date.parse(String(original.created)))) throw missingMaterial();
  }
  if (planCPreview()) {
    const latest = await readSource(client, actor, address);
    if (latest.revision !== original.revision || latest.frozen !== original.frozen || latest.path !== original.path ||
      latest.kind !== original.kind || latest.pages !== original.pages || latest.created !== original.created) throw missingMaterial();
  }
  const expiresIn = scope || original.frozen ? 300 : 3600;
  const signed = await signer.storage.from("course-materials").createSignedUrl(original.path, expiresIn);
  if (signed.error || !signed.data?.signedUrl) throw missingMaterial();
  return { sourceUrl: signed.data.signedUrl, expiresIn, ...(scope && { scope }) };
}
