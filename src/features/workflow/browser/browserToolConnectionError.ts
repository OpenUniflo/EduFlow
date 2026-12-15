type ConnectionFailure = "tool" | "network" | "unauthorized" | "origin" | "forbidden" | "protocol" | "https";

export class BrowserToolConnectionError extends Error {
  constructor(
    readonly kind: ConnectionFailure,
    message: string,
    readonly status?: number,
    readonly requiresOAuth = false,
  ) {
    super(message);
  }
}

async function rejectedResponseDetail(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let detail = "";
  let remaining = 4096;
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      detail += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.byteLength;
    }
  } catch {
    return "";
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return detail + decoder.decode();
}

export async function assertBrowserToolAccess(response: Response): Promise<void> {
  if ([408,429].includes(response.status)||response.status>=500) {
    void response.body?.cancel().catch(()=>undefined);
    throw new BrowserToolConnectionError("tool","服务暂时不可用（"+response.status+"）。",response.status);
  }
  if (response.status === 401) {
    const challenge = response.headers.get("www-authenticate") ?? "";
    void response.body?.cancel().catch(() => undefined);
    throw new BrowserToolConnectionError(
      "unauthorized",
      "此服务需要授权（401）。请按服务商要求登录或填入有效的 API 密钥。",
      401,
      /\b(?:resource_metadata\s*=|OAuth\b)/i.test(challenge),
    );
  }
  if (response.status === 403) {
    const detail = await rejectedResponseDetail(response);
    if (/\binvalid origin\b|\borigin\b.{0,80}\b(?:not allowed|not permitted|not authorized|rejected)\b/i.test(detail)) {
      throw new BrowserToolConnectionError("origin", "此服务不接受当前来源（403）。请联系服务方放行，或选择其他服务。", 403);
    }
    throw new BrowserToolConnectionError("forbidden", "服务拒绝访问（403）。请检查凭据和工具访问权限。", 403);
  }
}
