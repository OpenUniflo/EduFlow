import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { fileSchema, uploadDisabledMessage } from "../domain/v2/files";
import { FileField } from "../editor/v2/FileInput";
import { McpTrial } from "./McpTrial";
import { uploadFile } from "./workflowFiles";

it("keeps earlier workflow files visible without a picker or drop target", () => {
  const value = { kind: "workflow-file", id: "one", name: "sample.txt", size: 4, sha256: "a".repeat(64), mime: "text/plain" };
  const html = renderToStaticMarkup(<FileField schema={fileSchema()} title="Input" value={value} change={vi.fn()} teacher />);
  expect(html).toContain(uploadDisabledMessage);
  expect(html).toContain("sample.txt");
  expect(html).toContain("下载");
  expect(html).not.toMatch(/type="file"|wf-file-zone|学生上传/);
});

it("keeps text parameters available in MCP trials while blocking new files", () => {
  const tool = { externalName: "demo", name: "Demo", description: undefined, outputSchema: {},
    inputSchema: { properties: { image: { contentEncoding: "base64" }, note: { type: "string" } } },
    destructive: false, readOnly: true, unknownPermission: false };
  const html = renderToStaticMarkup(<McpTrial tools={[tool]} busy={false} lock={vi.fn()} verify={vi.fn()}
    draft={{ title: "Demo", url: "https://example.org", kind: "mcp", transport: "direct", method: "POST", auth: "none" }} />);
  expect(html).toContain(uploadDisabledMessage);
  expect(html).not.toContain('type="file"');
  expect(html).toContain('placeholder="string"');
});

it("stops programmatic uploads before starting a transfer", async () => {
  const stage = vi.fn();
  await expect(uploadFile(new File(["text"], "sample.txt"), stage)).rejects.toThrow(uploadDisabledMessage);
  expect(stage).not.toHaveBeenCalled();
});
