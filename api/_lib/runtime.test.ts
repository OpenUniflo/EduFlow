import { expect, it } from "vitest";
import { readEmbeddingEnvironment, readLlmEnvironment } from "./env";
import { usesBrowserAI } from "./runtime";

it("keeps hosted personal AI independent of offline learner state and workflow execution", () => {
  expect(usesBrowserAI({})).toBe(false);
  expect(usesBrowserAI({ VITE_EDUFLOW_BROWSER_WORKFLOW: "true" })).toBe(false);
  expect(usesBrowserAI({ VITE_EDUFLOW_BROWSER_AI: "true" })).toBe(true);
  expect(usesBrowserAI({ EDUFLOW_BROWSER_RUNTIME: "1" })).toBe(true);
});

it("returns actionable errors before calling an unavailable provider", () => {
  expect(() => readEmbeddingEnvironment({ EDUFLOW_EMBEDDING_ENABLED: "false", EMBEDDING_API_KEY: "unused" }))
    .toThrow(expect.objectContaining({ status: 503, code: "embedding_disabled" }));
  expect(() => readEmbeddingEnvironment({})).toThrow(expect.objectContaining({ status: 503, code: "embedding_disabled" }));
  expect(() => readLlmEnvironment({})).toThrow(expect.objectContaining({ status: 503, code: "platform_model_disabled" }));
});
