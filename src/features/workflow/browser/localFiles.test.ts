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
  it.each(["bad.json", "bad.png", "bad.pdf", "bad.exe", "bad/evil.csv"])("rejects %s", async name => {
    await expect(validateFile(name, new TextEncoder().encode("invalid").buffer)).rejects.toThrow();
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

describe("local Office inputs", () => {
  const sample = async (ext: "xlsx" | "docx", extra: Record<string, Uint8Array> = {}, level: 0 | 6 = 6) => {
    const { strToU8, zipSync } = await import("fflate");
    const [path, body, type] = ext === "xlsx"
      ? ["xl/workbook.xml", '<x:workbook xmlns:x="urn:test"><x:sheets/></x:workbook>', "spreadsheetml.sheet"]
      : ["word/document.xml", '<w:document xmlns:w="urn:test"><w:body/></w:document>', "wordprocessingml.document"];
    return zipSync({
      "_rels/.rels": strToU8("<Relationships/>"),
      "[Content_Types].xml": strToU8('<Types><Override PartName="/' + path +
        '" ContentType="application/vnd.openxmlformats-officedocument.' + type + '.main+xml"/></Types>'),
      [path]: strToU8(body),
      ...extra,
    }, {level}).slice();
  };
  it.each(["xlsx","docx"] as const)("round trips an unchanged %s, including stored and deflated parts", async ext => {
    for (const level of [0, 6] as const) {
      const bytes = await sample(ext, {}, level);
      const ref = await saveLocalFile(new File([bytes], "模拟." + ext.toUpperCase()));
      expect(ref.mime).toContain(ext === "docx" ? "wordprocessingml.document" : "spreadsheetml.sheet");
      expect(ref.id).toMatch(/^local:/);
      const saved = await readLocalFile(ref);
      expect(saved.type).toBe(ref.mime);
      expect(new Uint8Array(await saved.arrayBuffer())).toEqual(bytes);
      state.id = "different";
      await expect(readLocalFile(ref)).rejects.toThrow("重新选择");
      state.id = "student";
    }
  });
  it("accepts a default XML part type and a macOS FinderInfo trailer but rejects other tails", async () => {
    const xml = '<Types><Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>';
    const book = await sample("xlsx", {"[Content_Types].xml": new TextEncoder().encode(xml)});
    const file = new Uint8Array(book.length + 82);
    file.set(book);
    const trailer = new DataView(file.buffer, book.length);
    trailer.setUint32(0, 0x00051607);
    trailer.setUint32(4, 0x00020000);
    trailer.setUint16(24, 2);
    [9,50,32,2,82,0].forEach((n,i) => trailer.setUint32(26+i*4,n));
    await expect(validateFile("input.xlsx", file.buffer)).resolves.toContain("spreadsheetml");
    trailer.setUint32(46, 77);
    await expect(validateFile("input.xlsx", file.buffer)).rejects.toThrow();
  });
  it("matches field restrictions and only lists supported formats", async () => {
    const { supportedExtensions } = await import("./localFormats");
    expect(supportedExtensions(".XLSX，xls docm")).toEqual(["xlsx"]);
    expect(supportedExtensions("doc")).toEqual([]);
    expect(supportedExtensions("")).toHaveLength(13);
  });
  it("rejects wrong packages, truncated bytes, invalid XML, macros, encrypted and oversize entries", async () => {
    const book = await sample("xlsx");
    const bad = (b: Uint8Array) => expect(validateFile("bad.xlsx", b.slice().buffer)).rejects;
    await bad(await sample("docx")).toThrow();
    await bad(book.slice(0,-1)).toThrow();
    await bad(await sample("xlsx", {"xl/workbook.xml":new TextEncoder().encode("<workbook>")})).toThrow();
    await bad(await sample("xlsx", {"xl/vbaProject.bin":new Uint8Array(4)})).toThrow("宏");
    const encrypted = book.slice();
    encrypted[6] |= 1;
    await bad(encrypted).toThrow();
    const broken = await sample("xlsx", {"a.txt":new Uint8Array(3)}, 0);
    const dir = new DataView(broken.buffer).getUint32(broken.length - 6, true);
    broken[dir-1] ^= 1;
    await bad(broken).toThrow();
    const large = book.slice();
    const v = new DataView(large.buffer);
    v.setUint32(v.getUint32(large.length-6,true)+24, 80*1024*1024+1, true);
    await bad(large).toThrow("80 MB");
    const many = Object.fromEntries(Array.from({length:2998},(_,n)=>["item"+n,new Uint8Array()]));
    await bad(await sample("xlsx", many, 0)).toThrow("3000");
    const understated = book.slice();
    const view = new DataView(understated.buffer);
    view.setUint32(view.getUint32(understated.length-6,true)+24,1,true);
    view.setUint32(22,1,true);
    await bad(understated).toThrow();
  });
});
