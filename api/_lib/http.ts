import { acceptsRelease, releaseContract, releaseHeader, releaseToken } from "../../src/shared/releaseContract.js";
import { allowsBrowserModelSync } from './runtime.js';
import type { VercelRequest, VercelResponse } from "@vercel/node";

export type ApiHandler = (request: VercelRequest, response: VercelResponse) => Promise<void> | void;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

export function json(response: VercelResponse, status: number, body: unknown) {
  response.status(status).json(body);
}

export function methodNotAllowed(response: VercelResponse, allowed: string[]) {
  response.setHeader("Allow", allowed.join(", "));
  json(response, 405, { error: { code: "method_not_allowed", message: "Method not allowed" } });
}

export function activeRelease(env: NodeJS.ProcessEnv = process.env) {
  const current = releaseContract(env, allowsBrowserModelSync(env));
  if (!current) throw new ApiError(503, "preview_target_mismatch", "课程服务和发布环境不匹配，请联系管理员核对配置。");
  return current;
}

/** For callers in this service process. This identifies the running contract, not an actor. */
export function releaseHeaders() {
  const release = activeRelease();
  return release.courses ? { [releaseHeader]: releaseToken(release) } : {};
}

export function handleApi(handler: ApiHandler, scope?: "public-probe"): ApiHandler {
  return async (request, response) => {
    try {
      const current = activeRelease();
      const supplied = request.headers?.[releaseHeader];
      if (request.query?.__paired !== undefined) {
        if (!current.courses || request.query.__paired !== "1") {
          throw new ApiError(409, "release_mismatch", "当前服务不支持这个页面版本，请刷新。");
        }
        delete request.query.__paired;
      }
      if (current.courses || supplied !== undefined || scope === "public-probe") {
        response.setHeader(releaseHeader, releaseToken(current));
        response.setHeader("Cache-Control", "private, no-store");
        if (supplied === undefined) {
          if (current.courses && scope !== "public-probe") {
            // Old readers reuse private lists on 5xx. Old writers may discard
            // queued events and request keys on 4xx. No business code has run.
            const read = request.method === "GET" || request.method === "HEAD";
            throw new ApiError(read ? 408 : 503, "release_required", "页面版本过旧，请刷新页面，核对未同步的内容后重试。");
          }
        } else if (!acceptsRelease(current, supplied)) {
          throw new ApiError(409, "release_mismatch", "页面与课程服务版本不匹配，请刷新后重试。", { retryable: true });
        }
      }
      await handler(request, response);
    } catch (error) {
      if (error instanceof ApiError) {
        if (["release_mismatch", "release_required", "preview_target_mismatch"].includes(error.code)) {
          // A proxy can strip the incoming header even when both processes
          // are on the same release. Never acknowledge that response.
          response.setHeader(releaseHeader, "incompatible");
          response.setHeader("Cache-Control", "private, no-store");
        }
        json(response, error.status, { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } });
        return;
      }
      console.error("API request failed", error instanceof Error ? error.message : "Unknown error");
      json(response, 500, { error: { code: "internal_error", message: "Internal server error" } });
    }
  };
}

export function bearerToken(request: VercelRequest) {
  const value = request.headers.authorization;
  const match = typeof value === "string" ? /^Bearer\s+(.+)$/i.exec(value) : null;
  if (!match) throw new ApiError(401, "unauthorized", "A valid session is required");
  return match[1];
}
