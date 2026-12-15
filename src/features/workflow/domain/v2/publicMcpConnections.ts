import { z } from "zod";
import recommended from "./recommendedPublicMcpContracts.json" with { type: "json" };
import type { JsonSchema, WorkflowTool } from "./types.js";

const exaUrl = "https://mcp.exa.ai/mcp";
type Contract = { url: string; group: string; name: string; input: JsonSchema; output: JsonSchema };

// Keep the discovered schemas and their property order so connection
// metadata recreates the same contract digest as browser discovery.
const exa = {
  "web_search_exa": {
    "url": exaUrl,
    "group": "Exa",
    "name": "Web Search",
    "input": {
      "type": "object",
      "properties": {
        "query": {
          "description": "Natural language search query. Should be a semantically rich description of the ideal page, not just keywords. Optionally include category:<type> (company, people) to focus results — e.g. 'category:people John Doe software engineer'.",
          "type": "string",
          "minLength": 1
        },
        "numResults": {
          "description": "Number of search results to return (default: 10).",
          "type": "number"
        },
        "objective": {
          "description": "Goal for this search turn; say which documents should rank first, which should be excluded, and what specific facts or figures to pull from them.",
          "type": "string",
          "minLength": 1,
          "maxLength": 4096
        }
      },
      "required": [
        "query",
        "objective"
      ],
      "$schema": "http://json-schema.org/draft-07/schema#",
      "additionalProperties": false
    },
    "output": {}
  },
  "web_fetch_exa": {
    "url": exaUrl,
    "group": "Exa",
    "name": "Fetch Web Pages",
    "input": {
      "type": "object",
      "properties": {
        "urls": {
          "description": "URLs to read. Batch multiple URLs in one call.",
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "maxCharacters": {
          "description": "Maximum characters to extract per page (default: 3000)",
          "type": "number",
          "minimum": 1
        }
      },
      "required": [
        "urls"
      ],
      "$schema": "http://json-schema.org/draft-07/schema#",
      "additionalProperties": false
    },
    "output": {}
  }
} satisfies Record<string, Contract>;
type ToolName = keyof typeof exa | keyof typeof recommended;
// Imported JSON cannot contain the undefined properties inferred for union members.
const contracts = { ...exa, ...recommended } as unknown as Record<ToolName, Contract>;
const knownTool = z.custom<ToolName>(value => typeof value === "string" && Object.prototype.hasOwnProperty.call(contracts, value));

export const publicMcpConnectionSchema = z.strictObject({
  id: z.string().uuid(),
  version: z.number().int().positive().max(2147483647),
  url: z.string().max(240),
  tools: z.array(knownTool).min(1).max(Object.keys(contracts).length)
    .refine(tools => new Set(tools).size === tools.length),
}).refine(connection => connection.tools.every(name => contracts[name]?.url === connection.url));
export type PublicMcpConnection = z.infer<typeof publicMcpConnectionSchema>;

async function portableTool(connection: PublicMcpConnection, name: ToolName): Promise<WorkflowTool> {
  const { input, output, group } = contracts[name];
  const connectorRef = `browser:${connection.id}:${connection.version}`;
  // MCP connections use GET in the existing catalog signature. The MCP SDK
  // chooses the HTTP methods for the handshake and tool calls itself.
  const contract = {
    kind: "mcp", url: connection.url, method: "GET", transport: "direct", input, output,
    readOnly: true, destructive: false, tool: name,
  };
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(contract)));
  const contractDigest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  return {
    ref: `${connectorRef}:${name}`, name: contracts[name].name, contractDigest, inputSchema: input,
    outputSchema: output, available: true, sideEffect: "read", declaredReadOnly: true, declaredDestructive: false,
    adapter: "mcp", origin: "user", connectionRef: connection.id, connectorRef, version: connection.version, group,
  };
}

export function publicMcpTools(connection: PublicMcpConnection) {
  return Promise.all(connection.tools.map(name => portableTool(connection, name)));
}
