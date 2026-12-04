import { executeBrowserWorkflow, type BrowserCheckpoint, type BrowserMemoryRequest } from "./executeBrowserWorkflow";
import type { BrowserToolRequest } from "./browserToolTypes";
import type { WorkflowDefinitionV2, WorkflowTool, JsonValue } from "../domain/v2/types";
import type { BrowserModelConfiguration } from "@/shared/browser/modelClient";

type RuntimeMessage =
  | { type: "cancel" }
  | { type: "run"; definition: WorkflowDefinitionV2; input: JsonValue; environment?: Record<string, JsonValue>; configuration?: BrowserModelConfiguration;
      tools: WorkflowTool[]; definitions: Record<string, WorkflowDefinitionV2>; checkpoint?: BrowserCheckpoint; answer?: JsonValue }
  | { type: "operation-result"; id: string; value?: Record<string, JsonValue>; error?: string };

let current: AbortController | undefined;
const operations = new Map<string, { resolve(value: Record<string, JsonValue>): void; reject(error: unknown): void }>();

function operation(type: "tool" | "memory", request: BrowserToolRequest | BrowserMemoryRequest, signal: AbortSignal) {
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
    const {id,value,error}=event.data;
    const task=operations.get(id);
    operations.delete(id);
    if (error) task?.reject(new Error(error));
    else if (value) task?.resolve(value);
    return;
  }
  if (current) return;
  const { definition, input, configuration, environment, tools, definitions, checkpoint, answer } = event.data;
  const controller = new AbortController();
  current = controller;
  void executeBrowserWorkflow(definition, input, configuration, controller.signal,
    visit => self.postMessage({ type: "visit", visit }), environment, {
      tools,definitions,checkpoint,answer,
      executeTool:(request,signal)=>operation("tool",request,signal),
      memory:request=>operation("memory",request,controller.signal),
      onWaiting: state => self.postMessage({ type:"waiting", checkpoint:state }),
    },
  ).then(result => {
    if (!result.waiting) self.postMessage({ type: "result", result });
  }).catch(error => {
    const message = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "本机运行失败，请检查节点配置、模型或网络。";
    self.postMessage({ type: controller.signal.aborted ? "cancelled" : "error", message });
  }).finally(() => { current = undefined; });
});
