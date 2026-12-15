import { describe, expect, it, vi } from "vitest";
import { portableFiles, fileSchema } from "../domain/v2/files";
import { loadFileSelection, saveFileSelection, checkFileCopies, readLocalFile, saveLocalFile, validateFile, manageFiles } from "./localFiles";
const state = vi.hoisted(() => ({ id: "student", db: new Map<string, unknown>() }));
vi.mock("@/shared/api/supabaseClient", () => ({ supabaseClient: {auth:{getSession: async () => ({data:{session:{user:{id:state.id}}}})}} }));
vi.mock("@/shared/browser/accountStore", () => ({
  readAccountData: async (id: string, category: string) => state.db.get(id + category),
  updateAccountData: async (id: string, _key: string, update: (prev: unknown) => unknown) => {
    const value = update(state.db.get(id + _key)); state.db.set(id + _key, value); return value;
  },
}));
describe("local workflow files", () => {
  it("validates content and isolates reads by account, digest and lifetime", async () => {
    const ref = await saveLocalFile(new File(["sample"], "note.txt"));
    expect(await (await readLocalFile(ref)).text()).toBe("sample");
    await expect(readLocalFile({...ref,sha256:"changed"})).rejects.toThrow("重新选择");
    state.id = "teacher";
    await expect(readLocalFile(ref)).rejects.toThrow("重新选择");
    state.id = "student";
    expect(await manageFiles(state.id, ref.id)).toEqual([]);
    await expect(readLocalFile(ref)).rejects.toThrow("重新选择");
    const schema = fileSchema();
    expect(portableFiles({schema,ref,url:"blob:test",data:"data:text/plain;base64,dGVzdA=="})).toEqual({schema});
  });
  it.each(["bad.json", "bad.png", "bad.pdf", "bad.exe", "bad/evil.csv"])("rejects %s", name => {
    expect(() => validateFile(name, new TextEncoder().encode("invalid").buffer)).toThrow();
  });
});

it("blocks indirect copies in results, including short base64 strings", async () => {
  const ref = await saveLocalFile(new File(["synthetic-input-15"], "source.txt"));
  await expect(checkFileCopies(ref, {result:"quote: synthetic-input-15"})).rejects.toThrow();
  await expect(checkFileCopies(ref, {result:btoa("synthetic-input-15")})).rejects.toThrow();
  await expect(checkFileCopies(ref, {result:"analysis complete"})).resolves.toBeUndefined();
});

it("restores just the selected refs for this workflow and this account", async () => {
  state.id = "one";
  const ref = await saveLocalFile(new File(["case"],"demo.txt"));
  const schema = {type:"object", properties:{source:fileSchema(),note:{type:"string"}}};
  await saveFileSelection("A",schema,{source:ref,note:"not persisted"});
  expect(await loadFileSelection("A",schema)).toEqual({source:ref});
  expect(await loadFileSelection("B",schema)).toEqual({});
  state.id = "two";
  expect(await loadFileSelection("A",schema)).toEqual({});
  state.id = "one";
  await manageFiles("one",ref.id);
  await expect(loadFileSelection("A",schema)).rejects.toThrow("重新选择");
  await saveFileSelection("A",schema,{});
  expect(await loadFileSelection("A",schema)).toEqual({});
});

it("stores bytes, restores MIME and accepts legacy blobs while detecting corruption", async () => {
  state.id = "webkit";
  const ref = await saveLocalFile(new File(["hello"], "doc.txt"));
  const files = state.db.get(state.id + "workflow-file-blobs") as Record<string, { bytes: Uint8Array }>;
  const item = files[ref.id];
  expect(item.bytes).toBeInstanceOf(Uint8Array);
  expect(item).not.toHaveProperty("blob");
  expect((await readLocalFile(ref)).type).toBe("text/plain");
  item.bytes[1] = 0;
  await expect(readLocalFile(ref)).rejects.toThrow("损坏");
  state.db.set(state.id + "workflow-file-blobs", { [ref.id]: { ref, blob: new Blob(["hello"], { type: ref.mime }) } });
  expect(await (await readLocalFile(ref)).text()).toBe("hello");
});

it.each([["QuotaExceededError", "空间不足"], ["SecurityError", "禁止本机存储"]])("explains %s", async (name, message) => {
  const db = await import("@/shared/browser/accountStore");
  const mock = vi.spyOn(db, "updateAccountData").mockRejectedValueOnce(new DOMException("write", name));
  try {
    await expect(saveLocalFile(new File(["hello"], "file.txt"))).rejects.toThrow(message);
  } finally { mock.mockRestore(); }
});
