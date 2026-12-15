import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptBrowserModelSettings, encryptBrowserModelSettings } from "./browserModelEncryption";

describe("cloud model settings encryption", () => {
  it("uses a new nonce per write and decrypts the stored settings", () => {
    const key = randomBytes(32);
    const plaintext = '{"model":"test-model","key":"test-api-key"}';
    const encrypted = encryptBrowserModelSettings(plaintext, key, "learner");
    expect(encrypted).not.toContain("test-api-key");
    expect(encryptBrowserModelSettings(plaintext, key, "learner")).not.toBe(encrypted);
    expect(decryptBrowserModelSettings(encrypted, key, "learner")).toBe(plaintext);
  });

  it("rejects a ciphertext reassigned to another account or changed in storage", () => {
    const key = randomBytes(32);
    const value = encryptBrowserModelSettings("credentials", key, "learner");
    const stored = Buffer.from(value.slice(3), "base64url");
    stored[stored.length - 1] ^= 1;

    expect(() => decryptBrowserModelSettings(value, key, "other")).toThrow();
    expect(() => decryptBrowserModelSettings("v1." + stored.toString("base64url"), key, "learner")).toThrow();
  });
});
