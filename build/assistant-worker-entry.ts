import type { IncomingMessage, ServerResponse } from "node:http";
import type { VercelRequest } from "@vercel/node";
import assistant from "../api/assistant";
import { readBody, createResponse } from "./local-http-adapter";

export async function handleTurn(request: IncomingMessage, response: ServerResponse) {
  const incoming = Object.assign(request, { body: await readBody(request), query: {} });
  await assistant(incoming as VercelRequest, createResponse(response));
}
