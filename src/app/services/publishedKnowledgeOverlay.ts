import type { KnowledgeGraph } from "@/features/knowledge/types";

/** Public Courses and their Knowledge come from the same published revision. */
export function overlayPrivateKnowledge(published: KnowledgeGraph, authorized: KnowledgeGraph, userId: string): KnowledgeGraph {
  const publishedIds = new Set(published.nodes.map(node => node.id));
  const privateNodes = authorized.nodes.filter(node => !publishedIds.has(node.id) &&
    (node.scope === "tenant" || (node.scope === "user" && node.ownerId === userId)));
  if (!privateNodes.length) return published;

  const privateIds = new Set(privateNodes.map(node => node.id));
  const visibleIds = new Set([...publishedIds, ...privateIds]);
  const publishedEdgeIds = new Set(published.edges.map(edge => edge.id));
  const revisions = authorized.revisions.filter(revision => privateIds.has(revision.nodeId));
  const edges = authorized.edges.filter(edge => !publishedEdgeIds.has(edge.id) &&
    visibleIds.has(edge.source) && visibleIds.has(edge.target) && (privateIds.has(edge.source) || privateIds.has(edge.target)));

  return {
    nodes: [...published.nodes, ...privateNodes],
    revisions: [...published.revisions, ...revisions],
    edges: [...published.edges, ...edges],
  };
}
