import { Inflate } from "fflate";
import { SaxesParser } from "saxes";
import { MiB } from "../domain/v2/files";

const invalid = "Office 文档损坏、已加密或与扩展名不符，请重新选择。";
const limit = "Office 文档解压后不能超过 80 MB 或 3000 个条目。";
const unsafe = "不支持含宏、可执行内容或加密的 Office 文档。";
class OfficeError extends Error {}
function requireValid(ok: unknown, message = invalid): asserts ok {
  if (!ok) throw new OfficeError(message);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

// Inspect only the package manifest and main document as XML. Never resolve
// relationships, fetch external data, build a document tree or render markup.
function xmlPart(root: string, part: string, contentType: string) {
  const parser = new SaxesParser({ xmlns: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let depth = 0, found = false, xmlDefault = false;
  parser.on("doctype", () => { throw new OfficeError(unsafe); });
  parser.on("opentag", tag => {
    requireValid(++depth <= 256);
    if (depth === 1) requireValid(tag.local === root);
    if (root === "Types") {
      const type = tag.attributes.ContentType?.value || "";
      requireValid(!/macroenabled|vbaproject|macrosheet|activex/i.test(type), unsafe);
      if (tag.local === "Default" && tag.attributes.Extension?.value === "xml") {
        xmlDefault = type === contentType;
      }
      if (tag.local === "Override" && tag.attributes.PartName?.value === "/" + part) {
        requireValid(!found && type === contentType);
        found = true;
      }
    } else if (depth === 2 && tag.local === (root === "workbook" ? "sheets" : "body")) {
      found = true;
    }
  });
  parser.on("closetag", () => { depth--; });
  return {
    consume(bytes: Uint8Array) { parser.write(decoder.decode(bytes, { stream: true })); },
    finish() { parser.write(decoder.decode()).close(); requireValid(found || xmlDefault); },
  };
}

// Some macOS exports append an AppleDouble FinderInfo block. Accept only
// bounded metadata with an empty resource fork, never arbitrary trailing data.
function validEnd(view: DataView, offset: number) {
  const length = view.byteLength - offset;
  if (!length) return true;
  return length >= 82 && length <= 65535 &&
    view.getUint32(offset) === 0x00051607 && view.getUint32(offset + 4) === 0x00020000 &&
    view.getUint16(offset + 24) === 2 &&
    view.getUint32(offset + 26) === 9 && view.getUint32(offset + 30) === 50 &&
    view.getUint32(offset + 34) === length - 50 &&
    view.getUint32(offset + 38) === 2 && view.getUint32(offset + 42) === length &&
    view.getUint32(offset + 46) === 0;
}

function inspect(bytes: Uint8Array, excel: boolean) {
  const part = excel ? "xl/workbook.xml" : "word/document.xml";
  const type = "application/vnd.openxmlformats-officedocument." +
    (excel ? "spreadsheetml.sheet" : "wordprocessingml.document") + ".main+xml";
  const manifest = "[Content_Types].xml";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  // Limit the central directory before inflating. Reject split/ZIP64 archives,
  // ambiguous names and disagreement between local and central headers.
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65557); end--) {
    if (u32(end) === 0x06054b50 && validEnd(view, end + 22 + u16(end + 20))) break;
  }
  requireValid(end >= 0 && u32(end) === 0x06054b50 && u32(end + 4) === 0 && validEnd(view, end + 22 + u16(end + 20)));
  const count = u16(end + 10), directory = u32(end + 16);
  requireValid(count === u16(end + 8) && directory + u32(end + 12) === end);
  requireValid(count <= 3000, limit);
  const seen = new Set<string>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let cursor = directory, remaining = 80 * MiB;
  const entries = [];
  for (let i = 0; i < count; i++) {
    requireValid(cursor + 46 <= end && u32(cursor) === 0x02014b50);
    const flags = u16(cursor + 8), method = u16(cursor + 10), crc = u32(cursor + 16);
    const packed = u32(cursor + 20), size = u32(cursor + 24), len = u16(cursor + 28);
    const local = u32(cursor + 42);
    requireValid(!(flags & 0x2041), unsafe);
    requireValid((method === 0 || method === 8) && (!size || packed));
    requireValid(size <= remaining, limit);
    remaining -= size;
    requireValid(local + 30 <= directory && u32(local) === 0x04034b50 &&
      u16(local + 6) === flags && u16(local + 8) === method && u16(local + 26) === len);
    if (!(flags & 8)) requireValid(u32(local + 14) === crc && u32(local + 18) === packed && u32(local + 22) === size);
    const start = local + 30 + len + u16(local + 28);
    requireValid(start + packed <= directory && len > 0);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + len));
    requireValid(name === decoder.decode(bytes.subarray(local + 30, local + 30 + len)));
    requireValid(!seen.has(name) && !/(^\/|\\|\0|(?:^|\/)\.\.?(?:\/|$))/.test(name));
    requireValid(!/(?:vbaproject\.bin|\.exe|\.dll|\.js|\.vbs|\.xlsm|\.docm)$|\/(?:activex|macrosheets)\//i.test(name), unsafe);
    seen.add(name);
    entries.push({ name, local, start, packed, size, crc, method });
    cursor += 46 + len + u16(cursor + 30) + u16(cursor + 32);
  }
  requireValid(cursor === end && seen.has(manifest) && seen.has(part) && seen.has("_rels/.rels"));
  let previousEnd = 0;
  for (const entry of entries.sort((a, b) => a.local - b.local)) {
    const { name, local, start, packed, size, method } = entry;
    requireValid(local >= previousEnd && (previousEnd > 0 || local === 0));
    previousEnd = start + packed;
    const xml = name === manifest ? xmlPart("Types", part, type)
      : name === part ? xmlPart(excel ? "workbook" : "document", part, type) : undefined;
    let actual = 0, crc = -1;
    const consume = (chunk: Uint8Array) => {
      actual += chunk.length;
      requireValid(actual <= size, limit);
      for (let i = 0; i < chunk.length; i++) crc = crcTable[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
      xml?.consume(chunk);
    };
    // Bound actual output even if a forged directory understates its size.
    const inflate = method === 8 ? new Inflate(consume) : null;
    for (let off = start; off < previousEnd; off += 4096) {
      const chunk = bytes.subarray(off, Math.min(previousEnd, off + 4096));
      if (inflate) inflate.push(chunk, off + chunk.length === previousEnd);
      else consume(chunk);
    }
    requireValid(actual === size && (~crc >>> 0) === entry.crc);
    xml?.finish();
  }
}

export function validateOffice(bytes: ArrayBuffer, extension: "xlsx" | "docx") {
  try { inspect(new Uint8Array(bytes), extension === "xlsx"); }
  catch (error) { throw error instanceof OfficeError ? error : new OfficeError(invalid); }
}
