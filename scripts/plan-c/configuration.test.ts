import { writeFileSync } from "node:fs";
import { atlasEnabled, coursePreviewEnabled } from "../../src/shared/atlasVisibility";
import { browserFirstRelease } from "../../src/shared/browser/release";
import { planCPreview } from "../../api/_lib/planCPreview";
import { expect,it } from "vitest";
import { previewConfiguration } from "./configuration";
it("checks preview scope without requiring a real model or leaking configuration",()=>{
  const origin="http://127.0.0.1:54321";
  const env={EDUFLOW_PLAN_C_PREVIEW:"local",VITE_SUPABASE_URL:origin,SUPABASE_URL:origin,
    VITE_SUPABASE_PUBLISHABLE_KEY:"sample",SUPABASE_SECRET_KEY:"example-server-secret"};
  const report=previewConfiguration(env);
  expect(report).toMatchObject({preview:"enabled",supabase:true,hostedModel:"unset",publicSecret:false,embedding:"disabled"});
  expect(previewConfiguration({...env,VERCEL_ENV:"production"}).preview).toBe("mismatch");
  const invalid=previewConfiguration({...env,VITE_LLM_API_KEY:"example-secret",LLM_API_KEY:"sample",EDUFLOW_EMBEDDING_ENABLED:"true"});
  expect(invalid).toMatchObject({publicSecret:true,hostedModel:"incomplete",embedding:"incomplete"});
  expect(JSON.stringify([report,invalid])).not.toMatch(/sample|example-|127\.0\.0/);
});

it("matches the effective course, atlas and server switches to the suite mode", () => {
  const mode = process.env.EDUFLOW_SUITE_MODE;
  const actual = { server: planCPreview(), courses: coursePreviewEnabled, atlas: atlasEnabled, browser: browserFirstRelease };
  if (process.env.EDUFLOW_SUITE_RECEIPT) {
    writeFileSync(process.env.EDUFLOW_SUITE_RECEIPT,
      JSON.stringify({ id: process.env.EDUFLOW_SUITE_ID, ...actual }), { flag: "wx" });
  }
  if (mode) {
    expect(["default", "preview", "preview-no-map", "browser", "browser-no-map"]).toContain(mode);
    const enabled = mode !== "default";
    expect(actual).toEqual({ server: enabled, courses: enabled,
      atlas: enabled && !mode.endsWith("-no-map"), browser: mode.startsWith("browser") });
  } else {
    // Targeted tests outside the two frozen full suites may disable the map.
    expect(actual.courses).toBe(actual.server);
    expect(actual.atlas).toBe(actual.server && process.env.EDUFLOW_PLAN_C_DISABLE_ATLAS !== "1");
  }
});
