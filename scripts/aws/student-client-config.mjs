import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "vite";

export function writeStudentClientConfig(outDir) {
  const keyName = "VITE_SUPABASE_PUBLISHABLE_KEY";
  const key = process.env[keyName]?.trim() || loadEnv("production", process.cwd(), keyName)[keyName]?.trim();
  let publicKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? "");
  if (!publicKey && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key ?? "")) {
    const payload = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
    publicKey = payload.role === "anon";
  }
  if (!publicKey) throw new Error("A Supabase publishable key or anon JWT is required.");
  writeFileSync(resolve(outDir, "student-config.js"), "window.eduFlowPublishableKey = " + JSON.stringify(key) + ";\n");
}
