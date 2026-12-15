import * as client from "@/shared/browser/streamBrowserModel";
import { describe, expect, it, vi } from "vitest";
import { createWorkflowV2, createNodeV2 } from "../domain/v2/factory";
import {
  fileSchema,
  attachmentIssue,
  studentSlot,
  fileLimit,
  sameCaseInput,
  MiB,
  fileIssue,
  caseSchema,
} from "../domain/v2/files";
import { validateSchemaValue } from "../domain/v2/validation";
import { executeBrowserWorkflow } from "./executeBrowserWorkflow";

const file = {
  kind: "workflow-file" as const,
  name: "example.pdf",
  size: 300,
  id: "a",
  mime: "application/pdf",
  sha256: "a".repeat(64),
};
const schema = { type: "object", properties: { file: fileSchema() }, required: ["file"] };
describe("workflow file inputs", () => {
  it("requires permission before passing original bytes to a model", async () => {
    const g = createWorkflowV2();
    g.inputSchema = schema;
    const n = createNodeV2("core.llm", "model");
    n.writes = {};
    n.inputs = { attachments: { source: "input", pointer: "/file", onMissing: { mode: "error" } } };
    n.config = {
      ...n.config,
      prompt: { system: [], messages: [{ role: "user", content: [{ type: "text", text: "Read this." }] }] },
    };
    g.nodes.splice(1, 0, n);
    g.transitions = [
      { id: "a", from: "start", outlet: "next", to: "model" },
      { id: "b", from: "model", outlet: "next", to: "end" },
    ];
    const provider = vi
      .spyOn(client, "streamBrowserModel")
      .mockResolvedValue({ text: "ok", toolCalls: [], inputTokens: 0, outputTokens: 0, totalTokens: 0 });
    try {
      const run = (approved: boolean, model = "gpt-4o") =>
        executeBrowserWorkflow(
          g,
          { file },
          { endpoint: "https://example.com/v1", model, key: "" },
          new AbortController().signal,
          undefined,
          {},
          {
            file: async (request) => {
              expect(request.attachments).toEqual([file]);
              if (!approved) throw Error("已取消发送。");
              return { attachments: [{ name: file.name, mime: file.mime, buffer: [65, 66] }] };
            },
          },
        );
      await expect(run(false)).rejects.toThrow();
      await expect(run(true, "text-only")).rejects.toThrow();
      expect(provider).not.toHaveBeenCalled();
      await run(true);
      expect(provider.mock.calls[0][0].messages.slice(-1)[0]?.content).toEqual([
        { type: "file", filename: file.name, mediaType: file.mime, data: new Uint8Array([65, 66]) },
      ]);
    } finally {
      provider.mockRestore();
    }
  });
  it("keeps fixed fields authoritative and student slots out of runtime data", () => {
    const sample = { file: studentSlot, other: 1 };
    const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    expect(validateSchemaValue(caseSchema(schema, sample), sample).valid).toBe(true);
    expect(validateSchemaValue(schema, sample).valid).toBe(false);
    expect(sameCaseInput(sample, { file, other: 1 }, eq)).toBe(true);
    expect(sameCaseInput(sample, { file, other: 2 }, eq)).toBe(false);
    expect(sameCaseInput(sample, sample, eq)).toBe(false);
    expect(sameCaseInput({ file }, { file: { ...file, id: "b" } }, eq)).toBe(false);
  });
  it("enforces per-field and aggregate restrictions", () => {
    expect(fileIssue({ ...fileSchema(), "x-extensions": "docx,txt" }, file)).toBeTruthy();
    expect(fileIssue(fileSchema(true), [file, file])).toBe("");
    expect(fileLimit(Array(11).fill(file))).toBeTruthy();
    expect(fileLimit(Array(3).fill({ ...file, size: 20 * MiB }))).toBeTruthy();
    expect(attachmentIssue("text-only", [file])).toBeTruthy();
    expect(attachmentIssue("gpt-4o", [file])).toBe("");
    expect(attachmentIssue("gpt-4o", [{ ...file, mime: "text/plain" }])).toBeTruthy();
  });
  it("does not submit a retired parser to the file service", async () => {
    const g = createWorkflowV2();
    g.inputSchema = schema;
    const parse = createNodeV2("core.file_parse", "parse");
    parse.writes = { text: "/text" };
    g.nodes = [createNodeV2("core.start", "start"), parse, createNodeV2("core.end", "end")];
    g.entryNodeId = "start";
    g.transitions = [
      { id: "a", from: "start", outlet: "next", to: "parse" },
      { id: "b", from: "parse", outlet: "next", to: "end" },
    ];
    g.state.schema = { type: "object", properties: { text: { type: "string" } } };
    const op = vi.fn(async () => ({ text: "amount" }));
    await expect(executeBrowserWorkflow(
      g,
      { file },
      undefined,
      new AbortController().signal,
      undefined,
      {},
      { file: op },
    )).rejects.toThrow("尚未支持本机运行");
    expect(op).not.toHaveBeenCalled();
  });
});
