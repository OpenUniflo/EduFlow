import type { IncomingMessage, ServerResponse } from "node:http";
import type { VercelResponse } from "@vercel/node";

export async function readBody(request: IncomingMessage) {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  if (!chunks.length) return undefined;
  const text = Buffer.concat(chunks).toString("utf8");
  if (request.headers["content-type"]?.includes("application/json")) return JSON.parse(text);
  return text;
}

export function createResponse(response: ServerResponse) {
  const vercelResponse = Object.assign(response, {
    status(code: number) { response.statusCode = code; return vercelResponse; },
    json(value: unknown) {
      if (!response.hasHeader("Content-Type")) response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.end(JSON.stringify(value));
      return vercelResponse;
    }
  });
  return vercelResponse as unknown as VercelResponse;
}
