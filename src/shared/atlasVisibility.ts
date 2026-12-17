/** Release switch for the standalone knowledge map. Course trees use the same
 * knowledge data independently and must stay available when this is off. */
export const atlasEnabled: boolean = false;

export function knowledgePanelHref(nodeId: string) {
  return "/?" + new URLSearchParams({ object: "knowledge", objectNodeId: nodeId });
}
