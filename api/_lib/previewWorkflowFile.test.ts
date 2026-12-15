import { describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";
import sharp from "sharp";
import { previewValidationOnly, validatePreviewUpload } from "./previewWorkflowFile.js";

const ref = "abcdefghijklmnopqrst";
const url = "https://" + ref + ".supabase.co";
const preview = {
  VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "prototype",
  EDUFLOW_PREVIEW_FORMAT_ONLY_REF: ref, SUPABASE_URL: url, VITE_SUPABASE_URL: url,
};

describe("temporary workflow file policy", () => {
  it("requires an explicit opt-in for this preview branch and both storage URLs", () => {
    expect(previewValidationOnly(preview)).toBe(true);
    for (const key of Object.keys(preview)) {
      expect(previewValidationOnly({ ...preview, [key]: undefined })).toBe(false);
    }
    for (const change of [
      { VERCEL_ENV: "production" }, { VERCEL_GIT_COMMIT_REF: "main" },
      { SUPABASE_URL: "https://example.invalid" }, { VITE_SUPABASE_URL: "https://example.invalid" },
    ]) expect(previewValidationOnly({ ...preview, ...change })).toBe(false);
  });

  it("checks bytes, filename and actual size before committing the object", async () => {
    await expect(validatePreviewUpload(Buffer.from("你好"), "demo.TXT")).resolves.toEqual({ mime: "text/plain" });
    await expect(validatePreviewUpload(Buffer.from('{"ok":true}'), "demo.json")).resolves.toEqual({ mime: "application/json" });
    for (const [name, bytes] of [
      ["bad.json", Buffer.from("bad")], ["bad.txt", Buffer.from([255])], ["bad.md", Buffer.from("<svg>")],
      ["bad.csv", Buffer.from([0])], ["bad.png", Buffer.from("text")], ["bad.pdf", Buffer.from("text")],
      ["bad.xlsx", Buffer.from("text")], ["bad.bin", Buffer.from("text")], ["empty.txt", Buffer.alloc(0)],
      ["large.txt", Buffer.alloc(20 * 1024 * 1024 + 1, 65)],
    ] as const) await expect(validatePreviewUpload(bytes, name)).rejects.toMatchObject({ status: 422 });
  });

  it("checks the decoded image format", async () => {
    const png = await sharp({ create: { width: 3, height: 4, channels: 3, background: "white" } }).png().toBuffer();
    await expect(validatePreviewUpload(png, "test.png")).resolves.toEqual({ mime: "image/png" });
    await expect(validatePreviewUpload(png, "test.jpg")).rejects.toMatchObject({ status: 422 });
  });

  it("checks document parts and rejects active or mismatched archives", async () => {
    const doc = { "word/document.xml": strToU8("<document/>"), "[Content_Types].xml": strToU8("<Types/>") };
    const buf = Buffer.from(zipSync(doc));
    await expect(validatePreviewUpload(buf, "a.docx")).resolves.toMatchObject({ mime: expect.stringMatching(/wordprocessingml/) });
    await expect(validatePreviewUpload(buf, "a.xlsx")).rejects.toMatchObject({ status: 422 });
    const macro = Buffer.from(zipSync({ ...doc, "word/vbaProject.bin": new Uint8Array() }));
    await expect(validatePreviewUpload(macro, "a.docx")).rejects.toMatchObject({ status: 422 });
  });
});

const auth = vi.hoisted(() => ({ user: "other" }));
vi.mock("./supabase.js", () => ({
  createUserSupabase: async () => ({ user: { id: auth.user } }),
  createServerSupabase: () => ({
    storage: { from: () => ({}) },
    from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: { owner_id: "owner", sha256: "hash" } }),
    }) }) }),
    rpc: async () => ({ data: false }),
  }),
}));

it("denies unauthorized access before touching storage and enforces upload limits", async () => {
  const handler = (await import("../_handlers/workflowFiles.js")).default;
  for (const [body, code] of [
    [{ op: "start", name: "big.txt", size: 20 * 1024 * 1024 + 1 }, 422],
    [{ op: "start", name: "../bad.txt", size: 1 }, 422],
    ...["read", "finish", "pin", "status"].map(op => [{ op, id: crypto.randomUUID() }, 403]),
  ]) {
    const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
    await handler({ method: "POST", body } as never, response as never);
    expect(response.status).toHaveBeenCalledWith(code);
  }
});

it("accepts plain PDF pages without a canvas, rejects active or malformed documents", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.addPage();
  await expect(validatePreviewUpload(Buffer.from(await doc.save()), "sample.pdf"))
    .resolves.toEqual({ mime: "application/pdf" });
  doc.addJavaScript("empty", "");
  await expect(validatePreviewUpload(Buffer.from(await doc.save()), "active.pdf"))
    .rejects.toMatchObject({ status: 422 });
  await expect(validatePreviewUpload(Buffer.from("%PDF-1.7\n%%EOF"), "invalid.pdf"))
    .rejects.toMatchObject({ status: 422 });
});
