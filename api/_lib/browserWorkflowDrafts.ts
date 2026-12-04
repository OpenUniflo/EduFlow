import type { SupabaseClient } from "@supabase/supabase-js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { z } from "zod";
import { ApiError, json, methodNotAllowed } from "./http.js";
import { createServerSupabase } from "./supabase.js";
import { workflowSecretProjection } from "./workflowV2Protocol.js";

const uuid = z.string().uuid();
const documentSchema = z.object({
  definition: z.looseObject({
    schemaVersion: z.literal("2.0"), workflowId: uuid, revision: z.number().int().positive(),
    name: z.string().min(1).max(120), nodes: z.array(z.unknown()).max(300), transitions: z.array(z.unknown()).max(1200),
  }),
  editor: z.looseObject({ schemaVersion: z.literal(1), workflowId: uuid, editorRevision: z.number().int().positive(), definitionRevision: z.number().int().positive() }),
});
const requestSchema = z.strictObject({ document: documentSchema, version: z.number().int().nonnegative() });

export async function handleBrowserWorkflowDrafts(request: VercelRequest, response: VercelResponse, client: SupabaseClient, owner: string) {
  response.setHeader("Cache-Control", "private, no-store");
  const table = client.from("browser_workflow_drafts");
  if (request.method === "GET") {
    const result = await table.select("workflow_id,version,document,updated_at").eq("owner_user_id", owner)
      .order("updated_at", { ascending: false }).limit(100);
    if (result.error) throw new Error(`Browser workflow drafts read failed: ${result.error.code}`);
    return json(response, 200, { items: result.data });
  }
  if (request.method !== "PUT") return methodNotAllowed(response, ["GET", "PUT"]);
  const parsed = requestSchema.safeParse(request.body);
  if (!parsed.success) throw new ApiError(400, "INVALID_BROWSER_DRAFT", "工作流数据不符合保存格式。");
  const { document, version } = parsed.data;
  const id = document.definition.workflowId;
  const original = JSON.stringify(document);
  if (document.editor.workflowId !== id || document.editor.definitionRevision !== document.definition.revision ||
    Buffer.byteLength(original) > 512 * 1024 || original !== JSON.stringify(workflowSecretProjection(document))) {
    throw new ApiError(400, "INVALID_BROWSER_DRAFT", "工作流身份、版本或可同步内容无效。");
  }
  const row = { owner_user_id: owner, workflow_id: id, version: version + 1, document, updated_at: new Date().toISOString() };
  const write = createServerSupabase().from("browser_workflow_drafts");
  const result = version === 0
    ? await write.insert(row).select("version").single()
    : await write.update(row).eq("owner_user_id", owner).eq("workflow_id", id).eq("version", version).select("version").maybeSingle();
  if (result.error?.code === "23505" || (!result.error && !result.data)) {
    throw new ApiError(409, "REVISION_CONFLICT", "云端已有其他版本，本机编辑已保留。");
  }
  if (result.error) throw new Error(`Browser workflow draft write failed: ${result.error.code}`);
  if (!result.data) throw new Error("Browser workflow draft write returned no version.");
  return json(response, 200, { version: result.data.version });
}
