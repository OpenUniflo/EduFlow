import { z } from "zod";
import type { JsonSchema, WorkflowTool } from "./types.js";

const osmTags = new Set([
  "tourism", "leisure", "historic", "!tourism:hotel", "!tourism:guest_house",
  "!tourism:hostel", "!tourism:apartment", "!leisure:fitness_centre",
]);

type PublicEndpoint = {
  name: string;
  query: (key: string, value: string) => boolean;
};

const endpoints: Record<string, PublicEndpoint> = {
  "https://geocoding-api.open-meteo.com/v1/search": {
    name: "Open-Meteo 城市搜索",
    query: (key, value) => (key === "count" && /^(?:[1-9]|[1-9][0-9]|100)$/.test(value))
      || (key === "language" && ["en", "zh"].includes(value)),
  },
  "https://photon.komoot.io/api": { name: "Photon 地点搜索", query: () => false },
  "https://photon.komoot.io/reverse": {
    name: "Photon 附近地点",
    query: (key, value) => key === "osm_tag" && osmTags.has(value),
  },
  "https://api.open-meteo.com/v1/forecast": {
    name: "Open-Meteo 天气预报",
    query: (key, value) => key === "daily" && value === "precipitation_probability_max,temperature_2m_max",
  },
};

function publicEndpoint(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  const endpoint = endpoints[url.origin + url.pathname];
  if (!endpoint || url.href !== value || url.username || url.password || url.hash) return undefined;
  const query = [...url.searchParams];
  if (query.length > 16 || query.some(([key, value]) => !endpoint.query(key, value))) return undefined;
  return endpoint;
}

export const publicHttpConnectionSchema = z.strictObject({
  id: z.string().uuid(),
  version: z.number().int().positive().max(2147483647),
  url: z.string().max(600).refine(value => Boolean(publicEndpoint(value))),
});

export type PublicHttpConnection = z.infer<typeof publicHttpConnectionSchema>;
const inputSchema: JsonSchema = { type: "object", additionalProperties: true };
const outputSchema: JsonSchema = {};

export function publicHttpReference(connection: PublicHttpConnection) {
  return `browser:${connection.id}:${connection.version}:http`;
}

export async function publicHttpTool(connection: PublicHttpConnection): Promise<WorkflowTool> {
  const endpoint = publicEndpoint(connection.url);
  if (!endpoint) throw new Error("此公开 API 地址无法随工作流同步。");
  const contract = {
    kind: "http", url: connection.url, method: "GET", transport: "direct",
    input: inputSchema, output: outputSchema, readOnly: true, destructive: false, tool: "http",
  };
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(contract)));
  const contractDigest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  const language = new URL(connection.url).searchParams.get("language");
  const title = language ? `${endpoint.name} · ${language}` : endpoint.name;
  return {
    ref: publicHttpReference(connection), name: title, contractDigest, inputSchema, outputSchema,
    available: true, sideEffect: "read", declaredReadOnly: true, declaredDestructive: false,
    adapter: "http", origin: "user", connectionRef: connection.id,
    connectorRef: `browser:${connection.id}:${connection.version}`, version: connection.version, group: title,
  };
}
