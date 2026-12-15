import { BrowserWorkflowNodeFailure, executeBrowserNodeTest, executeBrowserWorkflow, type BrowserCheckpoint, type BrowserMemoryRequest } from "./executeBrowserWorkflow";
import type { BrowserToolRequest } from "./browserToolTypes";
import type { WorkflowDefinitionV2, WorkflowTool, JsonValue } from "../domain/v2/types";
import type { BrowserModelConfiguration } from "@/shared/browser/modelClient";

import type { WorkflowNodeTestInput } from "../repository/v2/WorkflowApiV2";

type RuntimeMessage =
  | { type: "cancel" }
  | { type: "test"; body: WorkflowNodeTestInput; environment: Record<string, JsonValue>; models: Record<string, BrowserModelConfiguration>; tools: WorkflowTool[] }
  | { type: "run"; definition: WorkflowDefinitionV2; input: JsonValue; environment?: Record<string, JsonValue>; models: Record<string, BrowserModelConfiguration>;
      tools: WorkflowTool[]; definitions: Record<string, WorkflowDefinitionV2>; checkpoint?: BrowserCheckpoint; answer?: JsonValue }
  | { type: "operation-result"; id: string; value?: Record<string, JsonValue>; error?: string; kind?:string; httpStatus?: number };

let current: AbortController | undefined;
const operations = new Map<string, { resolve(value: Record<string, JsonValue>): void; reject(error: unknown): void }>();

function operation(type: "tool" | "memory" | "file", request: Record<string,JsonValue> | BrowserToolRequest | BrowserMemoryRequest, signal: AbortSignal) {
  const id = crypto.randomUUID();
  return new Promise<Record<string, JsonValue>>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => {
      operations.delete(id);
      self.postMessage({ type: "operation-cancel", id });
      reject(signal.reason);
    };
    signal.addEventListener("abort",cancel,{once:true});
    operations.set(id,{
      resolve(value) {signal.removeEventListener("abort",cancel);resolve(value);},
      reject(error) {signal.removeEventListener("abort",cancel);reject(error);},
    });
    self.postMessage({type,id,request});
  });
}

self.addEventListener("message", (event: MessageEvent<RuntimeMessage>) => {
  if (event.data.type === "cancel") { current?.abort(); return; }
  if (event.data.type === "operation-result") {
    const {id,value,error,httpStatus,kind}=event.data;
    const task=operations.get(id);
    operations.delete(id);
    if (error) task?.reject(Object.assign(new Error(error), { httpStatus,kind }));
    else if (value) task?.resolve(value);
    return;
  }
  if (current) return;
  const controller = new AbortController();
  current = controller;
  if (event.data.type === "test") {
    const { body, environment, models, tools } = event.data;
    void executeBrowserNodeTest(body.definition, body.nodeId, body.input, body.state, environment,
      body.confirmExternalEffect, controller.signal, {
        stopBefore:body.upstream?body.nodeId:undefined,models, tools, file:(request,signal)=>operation("file",request,signal), executeTool: (request, signal) => operation("tool", request, signal),
      }).then(result => self.postMessage({ type: "result", result })).catch(error => {
      const message = error instanceof Error && /[一-鿿]/.test(error.message) ? error.message :
        error instanceof DOMException && error.name === "TimeoutError" ? "节点测试已超时，请检查网络或节点执行时间上限。" :
          "节点测试失败，请检查处理配置、模型或连接。";
      self.postMessage({ type: "error", message });
    }).finally(() => { current = undefined; });
    return;
  }
  const { definition, input, models, environment, tools, definitions, checkpoint, answer } = event.data;
  void executeBrowserWorkflow(definition, input, undefined, controller.signal,
    visit => self.postMessage({ type: "visit", visit }), environment, {
      tools,definitions,checkpoint,answer,models,
      file:(request,signal)=>operation("file",request,signal),
      executeTool:(request,signal)=>operation("tool",request,signal),
      memory:request=>operation("memory",request,controller.signal),
      onStepStart: step => self.postMessage({ type: "step-start", step }),
      onWaiting: state => self.postMessage({ type:"waiting", checkpoint:state }),
    },
  ).then(result => {
    if (!result.waiting) self.postMessage({ type: "result", result });
  }).catch(error => {
    const message = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "本机运行失败，请检查节点配置、模型或网络。";
    if (controller.signal.aborted) {
      self.postMessage({ type: "cancelled", message });
    } else if (error instanceof BrowserWorkflowNodeFailure) {
      const { stepId, nodeId, graphPath, input, cause } = error;
      const httpStatus = cause instanceof Error && "httpStatus" in cause && typeof cause.httpStatus === "number" ? cause.httpStatus : undefined;
      self.postMessage({ type: "error", message, httpStatus, failure: { stepId, nodeId, graphPath, input } });
    } else {
      self.postMessage({ type: "error", message });
    }
  }).finally(() => { current = undefined; });
});
