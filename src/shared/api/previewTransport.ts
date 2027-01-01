/** Selected once at build time. Only the app may attach the sample adapter.
 * Deliberately excludes headers, SDK sessions and the live transport. */
export const frontendDemo = import.meta.env.VITE_EDUFLOW_FRONTEND_DEMO === "true";
type Handler = (url: URL, method: string, body?: string) => Response | Promise<Response>;
let handler: Handler | undefined;

export function installPreviewTransport(respond: Handler) {
  if (!frontendDemo || handler) throw Error("演示数据源不可用。");
  handler = respond;
}

export function previewResponse(url: URL, method: string, body?: BodyInit | null) {
  if (!frontendDemo) return;
  if (method === "GET" && url.pathname === "/api/knowledge" && url.search === "?view=profile" && !body) return;
  if (!handler) throw Error("演示数据尚未就绪。");
  if (body && typeof body !== "string") return Response.json({error:{message:"演示版不上传文件。"}},{status:403});
  return handler(url, method, typeof body === "string" ? body : undefined);
}

export function isLoginRequest(url: URL, method: string) {
  if (url.origin !== new URL(import.meta.env.VITE_SUPABASE_URL).origin) return false;
  if (method === "GET") return url.pathname === "/auth/v1/user";
  return method === "POST" && (url.pathname === "/auth/v1/logout" && url.searchParams.get("scope") === "local" ||
    url.pathname === "/auth/v1/token" && ["password","refresh_token"].includes(url.searchParams.get("grant_type") ?? ""));
}
