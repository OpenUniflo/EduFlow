import type { KnowledgeNode } from "@/features/knowledge/types";

type EquivalentAlias = { knowledgeId: string; courseId?: string; pathId?: string };
type KnowledgeUrl = { pathname: string; search: string; hash: string };

/** Exact legacy alias lookup over the visible active catalog; aliases only on active Global nodes. */
function equivalentAlias(nodes: readonly KnowledgeNode[], legacyKnowledgeId: string): EquivalentAlias | null {
  if (!legacyKnowledgeId || nodes.some((node) => node.status === "active" && node.id === legacyKnowledgeId)) return null;
  const activeGlobal = nodes.filter((node) => node.scope === "global" && node.status === "active");

  const claims: EquivalentAlias[] = [];
  const seen = new Set<string>();
  for (const node of activeGlobal) {
    const aliases = node.metadata?.equivalentAliases;
    if (!Array.isArray(aliases)) continue;
    for (const candidate of aliases) {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
      const { knowledgeId, courseId, pathId } = candidate as Record<string, unknown>;
      if (knowledgeId !== legacyKnowledgeId) continue;
      if (courseId !== undefined && (typeof courseId !== "string" || !courseId)) continue;
      if (pathId !== undefined && (typeof pathId !== "string" || !pathId)) continue;
      const claim: EquivalentAlias = {
        knowledgeId: node.id,
        ...(typeof courseId === "string" ? { courseId } : {}),
        ...(typeof pathId === "string" ? { pathId } : {})
      };
      const identity = JSON.stringify(claim);
      if (seen.has(identity)) continue;
      seen.add(identity);
      claims.push(claim);
    }
  }
  return claims.length === 1 ? claims[0]! : null;
}

function paramsFrom(search: string) {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}

function withSearch(pathname: string, params: URLSearchParams, hash: string): KnowledgeUrl {
  const search = params.toString();
  return { pathname, search: search ? `?${search}` : "", hash };
}

function rewriteMicro(pathname: string, search: string, hash: string, nodes: readonly KnowledgeNode[]): KnowledgeUrl | null {
  const prefix = "/learn/micro/";
  const encodedId = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "";
  if (!encodedId || encodedId.includes("/")) return null;
  let legacyId: string;
  try { legacyId = decodeURIComponent(encodedId); } catch { return null; }
  const alias = equivalentAlias(nodes, legacyId);
  if (!alias) return null;

  const params = paramsFrom(search);
  if (!params.get("courseId") && alias.courseId) params.set("courseId", alias.courseId);
  const courseId = params.get("courseId") ?? "";
  const pathUnrelated = Boolean(courseId) && (!alias.courseId || courseId !== alias.courseId);
  if (alias.pathId && !params.get("pathId") && !pathUnrelated) params.set("pathId", alias.pathId);
  return withSearch(`${prefix}${encodeURIComponent(alias.knowledgeId)}`, params, hash);
}

function rewriteKnowledgeFocus(pathname: string, search: string, hash: string, nodes: readonly KnowledgeNode[]): KnowledgeUrl | null {
  if (pathname === "/courses/create") return null;
  if (pathname !== "/archive" && !/^\/courses\/[^/]+$/.test(pathname)) return null;
  const params = paramsFrom(search);
  const focus = params.get("focus");
  if (!focus?.startsWith("knowledge:")) return null;
  const alias = equivalentAlias(nodes, focus.slice("knowledge:".length));
  if (!alias) return null;
  params.set("focus", `knowledge:${alias.knowledgeId}`);
  return withSearch(pathname, params, hash);
}

/**
 * Rewrites only the legacy Knowledge URLs that must survive a merge. Any
 * unresolved, ambiguous, inactive, non-Global or unrelated URL is returned as
 * null so the caller keeps the existing route and startup/auth behaviour.
 */
export function resolveKnowledgeUrlCompatibility(input: { pathname: string; search: string; hash?: string; nodes: readonly KnowledgeNode[] }): KnowledgeUrl | null {
  const { pathname, search, nodes } = input;
  const hash = input.hash ?? "";
  return rewriteMicro(pathname, search, hash, nodes) ?? rewriteKnowledgeFocus(pathname, search, hash, nodes);
}
