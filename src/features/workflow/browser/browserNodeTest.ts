import { nodeAuthoring } from "../domain/v2/authoring";
import type { WorkflowNodeV2 } from "../domain/v2/types";

const supportedTypes = new Set(["core.function", "core.transform", "core.llm", "core.tool", "core.tool_dispatch"]);

export function browserNodeTestBlockReason(node: WorkflowNodeV2) {
  if (!supportedTypes.has(node.type) || nodeAuthoring(node).interrupt) {
    return "此节点依赖完整工作流，请运行工作流验证。";
  }
  if (node.type === "core.function" && (node.config.language !== "javascript" || node.config.implementation !== "code")) {
    return "浏览器节点测试支持 JavaScript 函数，请检查函数类型。";
  }
}
