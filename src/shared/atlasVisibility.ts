/** Release switch for the standalone knowledge map. Course trees use the same
 * knowledge data independently and must stay available when this is off. */
declare const __EDUFLOW_PLAN_C_COURSES__: boolean;
export const coursePreviewEnabled = typeof __EDUFLOW_PLAN_C_COURSES__ !== "undefined" && __EDUFLOW_PLAN_C_COURSES__ === true;
declare const __EDUFLOW_PLAN_C_ATLAS__: boolean;
export const atlasEnabled: boolean = typeof __EDUFLOW_PLAN_C_ATLAS__ !== "undefined"
  && __EDUFLOW_PLAN_C_ATLAS__ === true;

export function knowledgePanelHref(nodeId: string) {
  return "/?" + new URLSearchParams({ object: "knowledge", objectNodeId: nodeId });
}
