import { consolidatedResourceForPath, pairedHandlerPath } from "../src/shared/releaseContract";
import { readBody, createResponse } from "./local-http-adapter";
import type { Plugin } from "vite";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import healthHandler from "../api/_handlers/health";
import coursesHandler from "../api/_handlers/courses";
import courseAuthoringHandler from "../api/_handlers/course-authoring";
import knowledgeHandler from "../api/knowledge";
import learnerHandler from "../api/learner";
import workflowsHandler from "../api/workflows";
import materialsHandler from "../api/materials";
import parsingJobs from "../api/material-parsing-jobs";
import domainsHandler from "../api/domains";
import knowledgeGenerationHandler from "../api/knowledge-generation";
import assistantHandler from "../api/assistant";

export { consolidatedResourceForPath };

const handlers = new Map([
  ["/api/health", healthHandler],
  ["/api/knowledge", knowledgeHandler],
  ["/api/courses", coursesHandler],
  ["/api/course-authoring", courseAuthoringHandler],
  ["/api/learner", learnerHandler],
  ["/api/evidence", learnerHandler],
  ["/api/edge-actions", learnerHandler],
  ["/api/learning", learnerHandler],
  ["/api/micro", learnerHandler],
  ["/api/progress", learnerHandler],
  ["/api/navigation", learnerHandler],
  ["/api/workflows", workflowsHandler],
  ["/api/materials", materialsHandler],
  ["/api/domains", domainsHandler],
  ["/api/knowledge-generation", knowledgeGenerationHandler],
  ["/api/assistant", assistantHandler]
]);

/** Loaded on demand so feature code with the `@/` alias never enters the Vite config bundle. */
const lazyCoursePaths = new Set(["/api/course-intent", "/api/course-mapping"]);

export function localApiPlugin(): Plugin {
  return {
    name: "eduflow-local-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        const pairedPath = pairedHandlerPath(url.pathname);
        if (!pairedPath && url.pathname.startsWith("/api/paired/")) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const handler = pairedPath === "/api/material-parsing-jobs" ? parsingJobs : handlers.get(pairedPath ?? url.pathname);
        const lazy = lazyCoursePaths.has(url.pathname) || pairedPath === "/api/course";
        if (!handler && !lazy) return next();
        const query = Object.fromEntries(url.searchParams.entries());
        if (pairedPath) query.__paired = "1";
        // Mirror Vercel's rewrite contract while retaining the public client URL.
        const resource = consolidatedResourceForPath[url.pathname];
        if (resource) query.resource = resource;
        const vercelRequest = Object.assign(request, { body: await readBody(request), query }) as unknown as VercelRequest;
        const vercelResponse = createResponse(response);
        if (lazy) {
          const module = await server.ssrLoadModule("/api/course.ts");
          await (module.default as (req: VercelRequest, res: VercelResponse) => Promise<void>)(vercelRequest, vercelResponse);
          return;
        }
        await handler!(vercelRequest, vercelResponse);
      });
    }
  };
}
