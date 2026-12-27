import type { VercelRequest, VercelResponse } from "@vercel/node";
import edgeActions from "./_handlers/edge-actions.js";
import evidence from "./_handlers/evidence.js";
import workflowFiles from "./_handlers/workflowFiles.js";
import classwork from "./_handlers/classwork.js";
import learning from "./_handlers/learning.js";
import micro from "./_handlers/micro.js";
import progress from "./_handlers/progress.js";
import routePlan from "./_handlers/route-plan.js";
import navigation from "./_handlers/navigation.js";
import profile from "./_handlers/profile.js";
import records from "./_handlers/records.js";
import browserModelSettings from "./_handlers/browser-model-settings.js";
import { activeRelease, handleApi, json, methodNotAllowed } from "./_lib/http.js";

const release = handleApi((request, response) => {
  if (request.method !== "GET") return methodNotAllowed(response, ["GET"]);
  json(response, 200, activeRelease());
}, "public-probe");

export default async function learner(request: VercelRequest, response: VercelResponse) {
  if (request.query.resource === "release") {
    response.setHeader("Cache-Control", "private, no-store");
    return release(request, response);
  }
  if (request.query.resource === "workflow-files") return workflowFiles(request,response);
  if (request.query.resource === "classwork") return classwork(request,response);
  if (request.query.resource === "browser-model-settings") return browserModelSettings(request, response);
  if (request.query.resource === "edge-actions") return edgeActions(request, response);
  if (request.query.resource === "evidence") return evidence(request, response);
  if (request.query.resource === "route-plan") return routePlan(request, response);
  if (request.query.resource === "learning") return learning(request, response);
  if (request.query.resource === "micro") return micro(request, response);
  if (request.query.resource === "progress") return progress(request, response);
  if (request.query.resource === "navigation") return navigation(request, response);
  if (request.query.resource === "profile") return profile(request, response);
  if (request.query.resource === "records") return records(request, response);
  if (request.query.resource === "practice-submissions") return learning(request, response);
  return methodNotAllowed(response, ["GET", "POST", "PUT", "PATCH"]);
}
