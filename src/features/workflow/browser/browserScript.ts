import { getQuickJS } from "quickjs-emscripten";
import type { JsonValue } from "../domain/v2/types";

export async function runBrowserScript(code: string, input: Record<string, JsonValue>, context: Record<string, JsonValue>, signal: AbortSignal) {
  const engine = await getQuickJS();
  signal.throwIfAborted();
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(24 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    const deadline = performance.now() + 2_000;
    vm.runtime.setInterruptHandler(() => signal.aborted || performance.now() > deadline);
    const argumentsJson = JSON.stringify(JSON.stringify([input, context]));
    const result = vm.evalCode(`(() => { "use strict"; ${code}\n; return JSON.stringify(process(...JSON.parse(${argumentsJson}))); })()`);
    if (result.error) {
      result.error.dispose();
      throw new Error("脚本执行失败或超时，请检查 process(input, context) 函数。");
    }
    try {
      const value: unknown = JSON.parse(vm.getString(result.value));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("脚本必须返回可序列化的对象。");
      return value as Record<string, JsonValue>;
    } finally { result.value.dispose(); }
  } finally { vm.dispose(); }
}
