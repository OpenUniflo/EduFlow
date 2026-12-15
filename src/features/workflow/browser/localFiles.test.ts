import { describe, expect, it, vi } from "vitest";
import { portableFiles, fileSchema } from "../domain/v2/files";
import { checkFileCopies, readLocalFile, saveLocalFile, validateFile, manageFiles } from "./localFiles";
const state = vi.hoisted(() => ({ id: "student", db: new Map<string, unknown>() }));
vi.mock("@/shared/api/supabaseClient", () => ({ supabaseClient: {auth:{getSession: async () => ({data:{session:{user:{id:state.id}}}})}} }));
vi.mock("@/shared/browser/accountStore", () => ({
  readAccountData: async (id: string) => state.db.get(id),
  updateAccountData: async (id: string, _key: string, update: (prev: unknown) => unknown) => {
    const value = update(state.db.get(id)); state.db.set(id, value); return value;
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
