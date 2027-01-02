import { describe, expect, it } from "vitest";
import { atlasEdgeGroups } from "./atlasEdges";

const nodes = Array.from({ length: 18 }, (_, i) => ({ domainId: String(i % 3) }));
const index = new Map(nodes.map((_, i) => [String(i), i]));
const edge = (source: number, target: number) => ({ id: source + ":" + target, source: String(source), target: String(target) });

describe("atlas overview strokes", () => {
  it("leaves small graphs alone even with three links across the same two domains", () => {
    const edges = [edge(0, 1), edge(3, 1), edge(4, 0), edge(2, 5), edge(4, 5)];
    const result = atlasEdgeGroups(nodes.slice(0, 6), edges, index);
    expect(result.groups).toHaveLength(0);
    expect([...result.bundled]).toEqual([0, 0, 0, 0, 0]);
  });

  it("bundles only dense domain pairs using the same actual edge in either input order", () => {
    const local = nodes.flatMap((_, i) => nodes.flatMap((_, j) => i < j && i % 3 === j % 3 ? [edge(i, j)] : []));
    const edges = [edge(3, 1), edge(4, 0), edge(0, 1), edge(4, 5), edge(1, 2), edge(1, 99), ...local];
    const result = atlasEdgeGroups(nodes, edges, index);
    expect(result.groups).toEqual([{ source: 0, target: 1, id: "0:1", members: [0, 1, 2] }]);
    expect([...result.bundled.slice(0, 3)]).toEqual([1, 1, 1]);
    expect(result.bundled.slice(3).some(Boolean)).toBe(false);
    const reversed = atlasEdgeGroups(nodes, edges.reverse(), index);
    expect(reversed.groups[0]).toMatchObject({ source: 0, target: 1, id: "0:1" });
  });
});
