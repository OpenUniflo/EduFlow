import type { JsonValue, WorkflowTool } from "../domain/v2/types";
import type { BrowserTransport } from "./browserWorkflowTransport";

export type BrowserToolConnection = {
  id: string;
  title: string;
  url: string;
  kind: "http" | "mcp";
  transport: BrowserTransport;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  auth: "none" | "bearer" | "header" | "oauth";
  headerName?: string;
  clientId?: string;
  scopes?: string[];
  version: number;
  tools: WorkflowTool[];
};

export type BrowserToolDraft = Omit<BrowserToolConnection, "id" | "version" | "tools"> & { id?: string };

export type BrowserRuntimeTool = {
  ref: string;
  schema: WorkflowTool;
};

export type BrowserToolRequest = { ref: string; digest: string; input: Record<string, JsonValue> };
