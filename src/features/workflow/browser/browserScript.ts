import { getQuickJS } from "quickjs-emscripten";
import type { JsonValue } from "../domain/v2/types";

export async function runBrowserScript(code: string, input: Record<string, JsonValue>, context: Record<string, JsonValue>, signal: AbortSignal, files:Record<string,string|ArrayBuffer>={}) {
  const engine = await getQuickJS();
  signal.throwIfAborted();
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(24 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    const deadline = performance.now() + 2_000;
    let expired = false;
    vm.runtime.setInterruptHandler(() => {
      expired = performance.now() > deadline;
      return signal.aborted || expired;
    });
    const argumentsJson = JSON.stringify(JSON.stringify([input, context]));
    const values=vm.newObject();
    try{
      for(const [key,value] of Object.entries(files)){
        const handle=typeof value==="string"?vm.newString(value):vm.newArrayBuffer(value);
        try{vm.setProp(values,key,handle)}finally{handle.dispose()}
      }
      vm.setProp(vm.global,"__fileArgs",values);
    } finally { values.dispose() }
    const result = vm.evalCode(`((payload,files) => {
      "use strict";
      for (const [name,value] of Object.entries(files)) {
        Object.defineProperty(payload[0],name,{value:typeof value==="string"?value:new Uint8Array(value),enumerable:true,writable:true,configurable:true});
      }
      return JSON.stringify(((args)=>{ ${code}\n;return process(...args); })(payload));
    })(JSON.parse(${argumentsJson}),__fileArgs)`);
    if (result.error) {
      try {
        signal.throwIfAborted();
        if (expired) throw new Error("函数执行超时（2 秒），请检查循环或减少处理的数据量。");
        const name = vm.getProp(result.error, "name").consume(h => vm.typeof(h) === "string" ? vm.getString(h) : "");
        if (name === "SyntaxError") throw new Error("函数语法错误，请检查括号、引号和逗号。");
        if (name === "ReferenceError") throw new Error("函数使用了未定义的变量，请检查变量名和 process 函数。");
        const message = vm.getProp(result.error, "message").consume(h => vm.typeof(h) === "string" ? vm.getString(h) : "");
        // Only expose short, literal author messages. Never echo computed input, stack traces or credentials.
        const literal = message && [String.fromCharCode(34), "'", "`"].some(q => code.includes(q + message + q));
        if (name === "Error" && literal && message.length <= 160 &&
            !/[\u0000-\u001f\u007f]|https?:|[a-z0-9_-]{24}|bearer|api.?key|token|password|secret|密钥|密码/i.test(message)) {
          throw new Error(message);
        }
        throw new Error("函数执行失败，请核对输入字段、数据类型和返回值。");
      } finally { result.error.dispose(); }
    }
    try {
      const value: unknown = JSON.parse(vm.getString(result.value));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("脚本必须返回可序列化的对象。");
      return value as Record<string, JsonValue>;
    } finally { result.value.dispose(); }
  } finally { vm.dispose(); }
}
