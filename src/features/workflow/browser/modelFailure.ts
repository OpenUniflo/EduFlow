// Provider errors may contain request bodies, headers or complete file inputs.
// Keep the original object for recovery decisions and only expose a fixed explanation.
export function modelFailure(cause: unknown) {
  if (!cause || typeof cause !== "object") return cause;
  const {statusCode, name, cause: inner} = cause as {statusCode?: unknown; name?: string; cause?: unknown};
  if (typeof statusCode === "number" && Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599) {
    const hint = statusCode === 401 || statusCode === 403 ? "请检查个人模型密钥与访问权限。"
      : statusCode === 429 ? "请求受限，请检查额度或稍后重试。"
      : statusCode === 408 || statusCode === 504 ? "请求超时，请稍后重试。"
      : statusCode >= 500 ? "模型服务暂时不可用，请稍后重试。"
      : statusCode === 413 ? "请求过大，请缩小附件或输入内容。"
      : "请检查模型地址、模型名称及输入格式。";
    return new Error("个人模型调用失败（HTTP " + statusCode + "）。" + hint);
  }
  if (name === "TimeoutError") return new Error("个人模型请求超时，请检查网络或调整节点超时设置。");
  if (inner instanceof TypeError || name === "AI_APICallError")
    return new Error("无法连接个人模型，请检查网络、服务地址和浏览器跨域权限。");
  return cause;
}
