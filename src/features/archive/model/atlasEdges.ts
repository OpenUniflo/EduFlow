import type { ArchiveEdge, ArchiveNode } from "./atlasModel";

type DomainLink = { source: number; target: number; id: string; members: number[] };

// Only dense overviews benefit from bundling. A stable member edge supplies
// both endpoints, so the stroke follows visible nodes throughout an orbit.
export function atlasEdgeGroups(
  nodes: readonly Pick<ArchiveNode, "domainId">[],
  edges: readonly Pick<ArchiveEdge, "id" | "source" | "target">[],
  index: ReadonlyMap<string, number>
) {
  const bundled = new Uint8Array(edges.length);
  const pairs = new Map<string, DomainLink>();
  if (edges.length < 32) return { sparse: true, groups: [], bundled };

  edges.forEach((edge, i) => {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    if (source === undefined || target === undefined) return;
    const a = nodes[source].domainId;
    const b = nodes[target].domainId;
    if (!a || !b || a === b) return;
    const key = JSON.stringify(a < b ? [a, b] : [b, a]);
    const pair = pairs.get(key);
    if (!pair) {
      pairs.set(key, { source, target, id: edge.id, members: [i] });
      return;
    }
    pair.members.push(i);
    if (edge.id < pair.id) Object.assign(pair, { source, target, id: edge.id });
  });

  const groups = [...pairs.values()].filter(pair => pair.members.length >= 3);
  for (const pair of groups) for (const i of pair.members) bundled[i] = 1;
  return { sparse: false, groups, bundled };
}
