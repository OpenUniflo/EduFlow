import { activeRelease } from "./api/_lib/http";
import { mcpCatalog } from "./build/mcpCatalog";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { sites } from "./build/sites-vite-plugin";
import { localApiPlugin } from "./build/local-api-vite-plugin";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  for (const name of [
    "EDUFLOW_PLAN_C_PREVIEW",
    "EDUFLOW_PLAN_C_RELEASE",
    "EDUFLOW_RELEASE_REVISION",
    "EDUFLOW_PLAN_C_DISABLE_ATLAS",
    "VITE_EDUFLOW_BROWSER_FIRST",
    "EDUFLOW_BROWSER_RUNTIME",
    "EDUFLOW_BROWSER_MODEL_SYNC",
    "EDUFLOW_WORKFLOW_FILE_MODE",
    "VITE_SUPABASE_URL",
    "SUPABASE_URL",
    "SUPABASE_SECRET_KEY",
    "VITE_SUPABASE_PUBLISHABLE_KEY",
    "VITE_EDUFLOW_BROWSER_RUNTIME",
    "EDUFLOW_EMBEDDING_ENABLED",
    "EMBEDDING_PROVIDER",
    "EMBEDDING_BASE_URL",
    "EMBEDDING_API_KEY",
    "EMBEDDING_MODEL",
    "EMBEDDING_DIMENSIONS",
    "LLM_PROVIDER",
    "LLM_BASE_URL",
    "LLM_API_KEY",
    "LLM_MODEL"
  ]) {
    if (env[name]) process.env[name] = env[name];
  }
  const release = activeRelease(process.env);
  if (env.VITE_EDUFLOW_FRONTEND_DEMO === "true" &&
      (release.mode !== "preview" || release.storage !== "api" || !release.browserRuntime)) {
    throw Error("前端演示版需要独立的完整 Preview 和浏览器运行环境。");
  }
  return {
    define: {
      __EDUFLOW_RELEASE__: JSON.stringify(release),
      __EDUFLOW_PLAN_C_COURSES__: JSON.stringify(release.courses),
      __EDUFLOW_PLAN_C_ATLAS__: JSON.stringify(release.atlas),
    },
    plugins: [react(), sites(), localApiPlugin(), mcpCatalog(env)],
    worker: { format: "es" },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url))
      }
    },
    // Collect maintained tests only; ignored archives may contain historical .test files.
    test: {
      include: ["src/**/*.test.{ts,tsx,js,mjs}", "api/**/*.test.{ts,tsx,js,mjs}", "scripts/**/*.test.{ts,tsx,js,mjs}", "tests/**/*.test.{ts,tsx,js,mjs}", "build/**/*.test.{ts,tsx,js,mjs}"]
    },
    server: {
      port: 5173
    }
  };
});
