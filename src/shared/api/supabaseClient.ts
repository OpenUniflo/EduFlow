import { frontendDemo } from "./previewTransport";
import { serviceFetch } from "./releaseClient";
import { createClient } from "@supabase/supabase-js";

function requiredClientEnv(name: string, value: string | undefined) {
  if (import.meta.env.MODE === "test") return value?.trim() || (name === "VITE_SUPABASE_URL" ? "http://127.0.0.1:54321" : "test-publishable-key");
  if (!value?.trim()) throw new Error(`Missing client environment variable: ${name}`);
  return value;
}

/** Captured before Supabase consumes the recovery fragment from the URL. */
export const passwordRecoveryRequested = typeof window !== "undefined" && /(?:^|[#&])type=recovery(?:&|$)/.test(window.location.hash);

export const supabaseUrl = requiredClientEnv("VITE_SUPABASE_URL", import.meta.env.VITE_SUPABASE_URL);

export const supabaseClient = createClient(
  supabaseUrl,
  requiredClientEnv("VITE_SUPABASE_PUBLISHABLE_KEY", import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  {
    global: { fetch: serviceFetch },
    ...(frontendDemo ? { auth: {
      storageKey: "eduflow-demo-" + new URL(supabaseUrl).hostname,
      detectSessionInUrl: false,
    } } : {}),
  }
);
