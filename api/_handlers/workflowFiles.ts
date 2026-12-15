import { deploymentFeatures } from "../_lib/runtime.js";
import { createHash, randomUUID } from "node:crypto";
import { request } from "node:http";
import { z } from "zod";
import { createServerSupabase, createUserSupabase } from "../_lib/supabase.js";
import { ApiError, handleApi, json, methodNotAllowed } from "../_lib/http.js";
import {
  type FileRef,
  fileLimit,
  fileFields,
  fileIssue,
  refs,
  obj,
  isSlot,
  MiB,
} from "../../src/features/workflow/domain/v2/files.js";

type DB = ReturnType<typeof createServerSupabase>;
const bucket = "workflow-files";
type Row = { id: string; owner_id: string; name: string; bytes: number; mime: string; sha256: string };
const project = (row: Row): FileRef => ({
  kind: "workflow-file",
  id: row.id,
  name: row.name,
  size: row.bytes,
  mime: row.mime,
  sha256: row.sha256,
});
const path = (row: Row) => row.id + "/" + row.sha256;
function invalid(message: string): never {
  throw new ApiError(422, "file_invalid", message);
}
function denied(): never {
  throw new ApiError(403, "file_denied", "文件不可用或无权访问，请重新选择。");
}

async function get(db: DB, user: string, id: string, pending = false) {
  const { data: row, error } = await db.from("workflow_files").select("*").eq("id", id).maybeSingle();
  if (error || !row || (!pending && !row.sha256)) denied();
  if (
    row.owner_id !== user &&
    (pending || !(await db.rpc("workflow_file_access", { actor: user, file_id: id })).data)
  )
    denied();
  return row as Row;
}
export async function checkFiles(
  db: DB,
  user: string,
  input: unknown,
  schema?: unknown,
  publication = false,
  ownKeys?: string[],
) {
  const issue = fileLimit(input);
  if (issue) invalid(issue);
  for (const field of fileFields(schema)) {
    const value = obj(input)[field.key];
    if (value === undefined || (publication && isSlot(value))) continue;
    const problem = fileIssue(field.schema, value);
    if (problem) invalid(problem);
  }
  const own = new Set((ownKeys ?? []).flatMap((key) => refs(obj(input)[key])).map((r) => r.id));
  for (const ref of refs(input)) {
    if (!z.uuid().safeParse(ref.id).success) denied();
    const row = await get(db, user, ref.id);
    if ((publication || own.has(row.id)) && row.owner_id !== user) denied();
    const canonical = project(row);
    if ((Object.keys(canonical) as (keyof FileRef)[]).some((k) => canonical[k] !== ref[k])) denied();
    if (row.owner_id === user) {
      const pin = await db
        .from("workflow_files")
        .update({ retained: true })
        .eq("id", row.id)
        .select("id")
        .single();
      if (pin.error) denied();
    }
  }
}

const schema = z.object({
  op: z.enum(["start", "finish", "status", "read", "pin"]),
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(180).optional(),
  size: z
    .number()
    .int()
    .positive()
    .max(20 * MiB)
    .optional(),
});
function scanUpload(data: Buffer, name: string) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const fail = () => reject(new ApiError(503, "scan_unavailable", "文件服务暂时不可用，请重试。"));
    const req = request(
      {
        socketPath: process.env.WORKFLOW_FILE_SOCKET || "/run/eduflow-parser/files.sock",
        path: "/scan",
        method: "POST",
        headers: {
          "Content-Length": data.length,
          "X-Options": Buffer.from(JSON.stringify({ name })).toString("base64"),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", fail);
        res.on("end", () => {
          try {
            const result = JSON.parse(Buffer.concat(chunks).toString());
            if (result.error || res.statusCode !== 200)
              reject(new ApiError(422, "scan_error", result.error || "文件检查失败。"));
            else resolve(result);
          } catch {
            fail();
          }
        });
      },
    );
    req.on("error", fail);
    req.setTimeout(115000, () => req.destroy());
    req.end(data);
  });
}
export default handleApi(async (req, res) => {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  res.setHeader("Cache-Control", "private, no-store");
  const { user } = await createUserSupabase(req);
  const body = schema.safeParse(req.body);
  if (!body.success) invalid("请检查文件信息，单文件最多 20 MB。");
  const { op, name, size } = body.data;
  if (deploymentFeatures().workflowFileMode === "local" && (op === "start" || op === "finish")) {
    throw new ApiError(410, "local_files_only", "工作流文件仅保存在浏览器，请刷新页面后重新选择。");
  }
  const db = createServerSupabase(), storage = db.storage.from(bucket);
  if (op === "start") {
    if (!name || !size || /[\/\\\x00-\x1f\u202e]/u.test(name)) invalid("文件名称或大小无效。");
    // Unfinished signed uploads can be abandoned when the picker is closed.
    const expired=await db.from("workflow_files").select("id").is("sha256",null)
      .lt("created_at",new Date(Date.now()-86400000).toISOString()).limit(25);
    if(expired.data?.length){
      const ids=expired.data.map(row=>row.id);
      const removed=await storage.remove(ids.map(id=>"pending/"+id));
      if(!removed.error)await db.from("workflow_files").delete().in("id",ids).is("sha256",null);
    }
    const { count, error } = await db
      .from("workflow_files")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", user.id)
      .gte("created_at", new Date(Date.now() - 3600000).toISOString());
    if (error || count === null || count >= 100) invalid("暂时无法创建上传，请稍后重试。");
    const id = randomUUID(),
      tmp = "pending/" + id;
    const created = await db.from("workflow_files").insert({ id, name, bytes: size, owner_id: user.id });
    if (created.error) invalid("创建文件记录失败，请检查存储空间。");
    const signed = await storage.createSignedUploadUrl(tmp);
    if (!signed.data) invalid("申请上传失败。");
    return json(res, 200, { id, path: tmp, token: signed.data.token });
  }
  const id = body.data.id;
  if (!id) denied();
  const row = await get(db, user.id, id, op === "finish" || op === "status");
  if (op === "status") return json(res, 200, { file: row.sha256 ? project(row) : null });
  if (op === "finish") {
    if (row.sha256) return json(res, 200, project(row));
    const tmp = "pending/" + id;
    const file = await storage.download(tmp);
    if (!file.data || file.data.size !== row.bytes) {
      if(file.data)await storage.remove([tmp]);
      invalid("上传未完成，请重新上传。");
    }
    const bytes = Buffer.from(await file.data.arrayBuffer());
    const scan = await scanUpload(bytes, row.name).catch(async (err) => {
      await storage.remove([tmp]);
      throw err;
    });
    row.mime = String(scan.mime);
    row.sha256 = createHash("sha256").update(bytes).digest("hex");
    const copy = await storage.upload(path(row), bytes, {
      contentType: "application/octet-stream",
      upsert: false,
    });
    if (copy.error) invalid("保存文件失败，请重试。");
    const result = await db
      .from("workflow_files")
      .update({ sha256: row.sha256, mime: row.mime })
      .eq("id", id)
      .is("sha256", null)
      .select("id")
      .single();
    if (result.error) invalid("确认上传失败，请重试。");
    await storage.remove([tmp]);
    return json(res, 200, project(row));
  }
  if (op === "pin") {
    if (row.owner_id === user.id) {
      const result = await db.from("workflow_files").update({ retained: true }).eq("id", id).select("id").single();
      if (result.error) invalid("文件已过期。");
    }
    return json(res, 200, project(row));
  }
  if (op === "read") {
    const link = await storage.createSignedUrl(path(row), 90, { download: row.name });
    if (!link.data) denied();
    const url = new URL(link.data.signedUrl);
    return json(res, 200, { url: url.pathname + url.search });
  }
  invalid("不支持此文件操作。");
});
