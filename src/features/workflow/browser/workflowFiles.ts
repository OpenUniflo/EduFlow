import { apiRequest, ApiRequestError } from "@/shared/api/apiClient";
import { supabaseClient, supabaseUrl } from "@/shared/api/supabaseClient";
import { type FileRef, refs, isRef, fileLimit, obj } from "../domain/v2/files";
import type { JsonSchema } from "../domain/v2/types";

function call<T>(op: string, args: object, signal?: AbortSignal) {
  return apiRequest<T>("/api/learner?resource=workflow-files", {
    method: "POST",
    body: JSON.stringify({ ...args, op }),
    signal,
  });
}
// A dropped response must never start a second scan or make an unchecked file usable.
export async function finishUpload(id: string, stage: (msg: string) => void) {
  const controller = new AbortController();
  let poll: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<FileRef>((resolve, reject) => {
      const check = async () => {
        if(controller.signal.aborted) return;
        stage("正在核实安全检查结果");
        try {
          const {file} = await call<{file:FileRef|null}>("status",{id},AbortSignal.any([controller.signal,AbortSignal.timeout(9000)]));
          if(file && isRef(file) && file.id === id){resolve(file);return;}
        } catch (error) {
          if(error instanceof ApiRequestError && error.status<500){reject(error);return;}
        }
        if(!controller.signal.aborted)poll=setTimeout(check,12000);
      };
      poll=setTimeout(check,15000);
      deadline=setTimeout(()=>reject(Error("安全检查超时，请检查网络后重试。")),120000);
      call<FileRef>("finish",{id},controller.signal).then(resolve,error=>{
        if(error instanceof ApiRequestError && error.status<500)reject(error);
        else stage("连接中断，正在核实安全检查结果");
      });
    });
  } finally {
    controller.abort();
    clearTimeout(poll);
    clearTimeout(deadline);
  }
}
export async function uploadFile(file: File, stage: (msg: string) => void) {
  stage("准备上传");
  const { id, token, path } = await call<{ id: string; token: string; path: string }>("start", {
    name: file.name,
    size: file.size,
  });
  stage("上传中");
  const { error } = await supabaseClient.storage
    .from("workflow-files")
    .uploadToSignedUrl(path, token, file, { contentType: "application/octet-stream" });
  if (error) throw Error("上传中断，请重试。");
  stage("安全检查中");
  return finishUpload(id,stage);
}
export async function fileUrl(f: FileRef, signal?: AbortSignal) {
  const { url } = await call<{ url: string }>("read", { id: f.id }, signal);
  const storage = new URL(url, supabaseUrl);
  if (storage.origin !== new URL(supabaseUrl).origin || !storage.pathname.startsWith("/storage/v1/object/sign/workflow-files/"))
    throw Error("文件下载地址无效，请重新选择。");
  return storage.href;
}
export async function pinFiles(input: unknown, signal?: AbortSignal) {
  const issue = fileLimit(input);
  if (issue) throw Error(issue);
  for (const f of refs(input)) {
    const current = await call<FileRef>("pin", { id: f.id }, signal);
    if (
      current.sha256 !== f.sha256 ||
      current.size !== f.size ||
      current.name !== f.name ||
      current.mime !== f.mime
    )
      throw Error("文件信息不匹配，请重新选择。");
  }
}
export async function operateFile(request: JsonSchema, signal: AbortSignal, approval?:import('./runConsent').RunApproval): Promise<JsonSchema> {
  if(request.readFields){
    const {scriptArguments}=await import("./fileArguments");
    return await scriptArguments(obj(request.readFields),signal) as unknown as JsonSchema;
  }
  const files = refs(request.files);
  if (request.model) {
    const attached = refs(request.attachments);
    if (attached.length) await pinFiles(attached, signal);
    signal.throwIfAborted();
    if (
      !(approval && approval.models.has(String(request.model)) && (await import('./runConsent')).coveredFiles(approval, [...files,...attached])) &&
      !window.confirm(
        "发送到 " +
          String(request.model) +
          "？\n" +
          (attached.length ? attached : files).map((f) => f.name + " (" + f.sha256.slice(0, 8) + ")").join("、") +
          "\n" +
          (attached.length ? "包含原文件和本次提示词。" : "仅发送提示词及其中引用的解析内容。"),
      )
    )
      throw Error("已取消发送。");
    signal.throwIfAborted();
    const values = [];
    for (const f of attached) {
      if (!["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(f.mime))
        throw Error("模型附件仅支持图片或 PDF，请改用支持此格式的 MCP 或 API。");
      const result = await fetch(await fileUrl(f, signal), { signal, credentials: "omit" });
      if (!result.ok) throw Error("读取附件失败。");
      const buffer = await result.arrayBuffer();
      values.push({ name: f.name, mime: f.mime, buffer });
    }
    return { attachments: values } as unknown as JsonSchema;
  }
  throw Error("请选择外部工具或支持附件的模型处理文件。");
}
