import { nodeAuthoring } from "../domain/v2/authoring";
import type {
  StepRecovery as Recovery,
  WorkflowNodeV2,
  WorkflowTool,
} from "../domain/v2/types";
import { BrowserToolConnectionError } from "./browserToolConnectionError";

export const safeRead = (tool?: WorkflowTool) =>
  !!tool &&
  tool.declaredReadOnly === true &&
  !tool.declaredDestructive &&
  tool.sideEffect === "read";

export function operationError(error: unknown) {
  const info = error instanceof BrowserToolConnectionError ? error : undefined;
  return {
    error: error instanceof Error ? error.message : "本机工具运行失败。",
    httpStatus: info?.status,
    kind:
      info?.kind ??
      (error instanceof DOMException && error.name === "TimeoutError"
        ? "timeout"
        : undefined),
  };
}

// Whitelist failures at their execution boundary. A plain error, missing input,
// permission failure or ambiguous write never authorizes a fallback.
export function recovery(
  node: WorkflowNodeV2,
  tools: Map<string, WorkflowTool>,
  cause: unknown,
  deadline: AbortSignal,
): Recovery | undefined {
  const behavior = nodeAuthoring(node);
  if (deadline.aborted || !(behavior.failureOutlet || behavior.collectStatus))
    return;
  const error = cause as {
    kind?: string;
    name?: string;
    httpStatus?: number;
    statusCode?: number;
    isRetryable?: boolean;
    cause?: unknown;
  };
  const status = error?.httpStatus ?? error?.statusCode;
  if (
    status !== undefined &&
    status !== 408 &&
    status !== 429 &&
    !(status >= 500 && status < 600)
  )
    return;
  const timeout =
    error?.name === "TimeoutError" ||
    error?.kind === "timeout" ||
    status === 408;
  const tool = node.type === "core.tool",
    batch = node.type === "core.tool_dispatch";
  if (tool && !safeRead(tools.get(String(node.config.toolRef)))) return;
  if (
    batch &&
    (!Array.isArray(node.config.allowedToolRefs) ||
      !node.config.allowedToolRefs.every((ref) =>
        safeRead(tools.get(String(ref))),
      ))
  )
    return;
  let category: string;
  if (tool || batch || node.type === "core.llm") {
    if (
      !timeout &&
      !status &&
      error?.kind !== "network" &&
      error?.kind !== "tool" &&
      error?.kind !== "provider" &&
      !(
        node.type === "core.llm" &&
        (error?.isRetryable === true || error?.cause instanceof TypeError)
      )
    )
      return;
    category = timeout
      ? "timeout"
      : status === 429
        ? "rate_limit"
        : node.type === "core.llm"
          ? "provider"
          : "tool";
  } else if (
    (node.type === "core.function" || node.type === "core.transform") &&
    (error?.kind === "code" || timeout)
  )
    category = timeout ? "timeout" : "code";
  else return;
  const code =
    category === "timeout"
      ? "NODE_TIMEOUT"
      : category === "rate_limit"
        ? "RATE_LIMITED"
        : category.toUpperCase() + "_FAILED";
  const message =
    category === "timeout"
      ? "节点执行超时"
      : category === "rate_limit"
        ? "服务请求过于频繁"
        : category === "code"
          ? "计算失败"
          : error?.kind === "network"
            ? "无法连接服务"
            : "服务暂时不可用";
  return {
    code,
    category,
    message,
    mode: behavior.collectStatus ? "unavailable" : "failure",
    ...(status ? { httpStatus: status } : {}),
  };
}
