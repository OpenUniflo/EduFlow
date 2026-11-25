import { expect, it } from "vitest";
import { packageRequirements } from "./workflowTemplatePackage";

it("keeps model tool suggestions and independent tool execution in the template resource manifest", () => {
  const component = {
    id: "inventory", key: "inventory@1", revision: 1, editor: {},
    definition: { name: "Inventory", nodes: [
      { id: "model", type: "core.llm", config: { providerRef: "model", modelRef: "a", allowedToolRefs: ["stock"] } },
      { id: "reply", type: "core.llm", config: { providerRef: "model", modelRef: "a", allowedToolRefs: [] } },
      { id: "dispatch", type: "core.tool_dispatch", config: { allowedToolRefs: ["stock"] } },
    ] },
  };
  const root = { ...component, id: "root", key: "", definition: { name: "Root", nodes: [] } };
  expect(packageRequirements({ root, children: [component] }).map(item => [item.componentId, item.nodeId, item.field, item.reference])).toEqual([
    ["inventory@1", "model", "providerRef", "model"],
    ["inventory@1", "model", "allowedToolRefs", "stock"],
    ["inventory@1", "reply", "providerRef", "model"],
    ["inventory@1", "dispatch", "allowedToolRefs", "stock"],
  ]);
});
