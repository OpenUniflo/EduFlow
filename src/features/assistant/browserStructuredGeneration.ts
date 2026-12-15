import { readBrowserModelConfiguration, streamBrowserModel } from "@/shared/browser/modelClient";
import type { StructuredGenerationClient } from "@/features/knowledge/generation/types";

export function browserStructuredGeneration(accountId: string, signal?: AbortSignal): StructuredGenerationClient {
  return {
    async generateJson(request) {
      const configuration = await readBrowserModelConfiguration(accountId);
      if (!configuration) throw new Error("请先在「设置」中配置本机 AI 模型。");
      const timeout = AbortSignal.timeout(90_000);
      const output = await streamBrowserModel({
        configuration,
        system: request.system,
        messages: [{ role: "user", content: request.user }],
        maxOutputTokens: request.maxTokens,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const text = output.text.trim();
      const fenced = /^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i.exec(text);
      let value: unknown;
      try { value = JSON.parse(fenced?.[1] ?? text); }
      catch { throw new Error("模型未返回可用的结构化结果，请调整目标或重试。"); }
      return {
        value,
        metadata: {
          stage: request.stage, promptVersion: request.promptVersion, schemaVersion: request.schemaVersion,
          provider: "browser", model: configuration.model, requestId: crypto.randomUUID(), generatedAt: new Date().toISOString(),
          promptTokens: output.inputTokens, completionTokens: output.outputTokens,
        },
      };
    },
  };
}
