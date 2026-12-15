const privateField = /^(?:attachmentSourceIds|attachments?|api[_-]?key|authorization|(?:access|refresh)[_-]?token|password|credentials?|secret|fileUrl|downloadUrl|signedUrl|base64|dataUrl|rawFile|fileBytes|inputSnapshot|runLogs?)$/i;
const embedded = /(?:\blocal:[a-z\d-]+|\bblob:https?:|\bdata:[\w.+/-]*[^,\s]*;base64,|\/storage\/v1\/object\/(?:sign|authenticated)\/|[?&](?:x-amz-signature|signature|token)=|(?:sk-|sb_secret_)[\w-]{12,}|Bearer\s+\S{8,}|[A-Za-z0-9+/]{160,}={0,2})/i;

// This guard also runs at the API boundary. Schema property names are not values.
export function assertSubmissionSafe(value: unknown, limit = 1024 * 1024) {
  const error = () => Error("请移除附件、文件地址、原始文件内容或凭据后再提交。");
  function visit(item: unknown, depth: number) {
    if (depth > 80) throw error();
    if (typeof item === "string") { if (embedded.test(item)) throw error(); return; }
    if (!item || typeof item !== "object") return;
    if (item instanceof ArrayBuffer || ArrayBuffer.isView(item) || (typeof Blob !== "undefined" && item instanceof Blob)) throw error();
    if (Array.isArray(item)) {
      if (item.length > 128 && item.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) throw error();
      for (const child of item) visit(child, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(item)) {
      if (embedded.test(key) || (key === "kind" && child === "workflow-file") ||
          (privateField.test(key) && child != null && !(Array.isArray(child) && !child.length) &&
           !(typeof child === "object" && ("source" in child || "type" in child)))) throw error();
      visit(child, depth + 1);
    }
  }
  visit(value, 0);
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > limit) throw Error("提交内容过大，请精简运行结果。");
}
