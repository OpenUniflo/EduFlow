import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createUserSupabase } from "./_lib/supabase.js";
import { ApiError, handleApi, json } from "./_lib/http.js";
import { handleWorkflowV2 } from "./_lib/workflowV2.js";
import { handleBrowserWorkflowDrafts } from "./_lib/browserWorkflowDrafts.js";
import { handleMcpOAuthCallback } from "./_lib/mcpAuth.js";

export default handleApi(async (request: VercelRequest, response: VercelResponse) => {
  // The OAuth redirect is a browser navigation and therefore has no bearer token.
  // Its opaque state resolves the owning user server-side; every other resource
  // still requires a validated session below.
  if (request.method === "GET" && request.query.resource === "mcp-auth" && request.query.op === "callback") {
    await handleMcpOAuthCallback(request, response);
    return;
  }
  const { client, user } = await createUserSupabase(request);
  const resource = request.query.resource;
  const op = request.query.op;
  const action = typeof request.body === "object" && request.body ? request.body.action : undefined;
  const writes = request.method === "POST" || request.method === "PUT" || request.method === "PATCH";
  if (writes && (resource === "node-tests" || resource === "p5" ||
    (resource === "runs" && op !== "cancel") || (resource === "threads" && op !== "cancel") ||
    resource === "evaluations" || resource === "evaluation-config" || resource === "tools" || resource === "mcp-auth" ||
    (resource === "extensions" && (action === "test" || action === "inspect")))) {
    throw new ApiError(410, "CLOUD_WORKFLOW_DISABLED", "此版本仅在浏览器中执行工作流。");
  }
  if (resource === "browser-drafts") {
    await handleBrowserWorkflowDrafts(request, response, client, user.id);
    return;
  }
  try { if (await handleWorkflowV2(request, response, user.id, client)) return; }
  catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const details = error.details as { diagnostics?: unknown; requestId?: string; clientRequestId?: string; draftGeneration?: number; scope?: string } | undefined;
    json(response, error.status, { error: { code: error.code, message: error.message, ...(details ? { details } : {}), ...(details?.diagnostics ? { diagnostics: details.diagnostics } : {}), requestId: details?.requestId ?? crypto.randomUUID(), ...(details?.clientRequestId ? { clientRequestId: details.clientRequestId } : {}), ...(details?.draftGeneration !== undefined ? { draftGeneration: details.draftGeneration } : {}) } });
    return;
  }
  throw new ApiError(404, "NOT_FOUND", "Unknown Workflow resource");
});
