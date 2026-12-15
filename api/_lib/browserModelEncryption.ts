import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const format = "v1";
const associatedData = (owner: string) => Buffer.from(`eduflow:browser-model-settings:${format}:${owner}`);

export function encryptBrowserModelSettings(value: string, key: Buffer, owner: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(associatedData(owner));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return format + "." + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function decryptBrowserModelSettings(value: string, key: Buffer, owner: string) {
  if (!value.startsWith(format + ".")) throw new Error("Unsupported model settings encryption format");
  const encrypted = Buffer.from(value.slice(format.length + 1), "base64url");
  if (encrypted.length <= 28) throw new Error("Invalid encrypted model settings");
  const decipher = createDecipheriv("aes-256-gcm", key, encrypted.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(associatedData(owner));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString("utf8");
}
