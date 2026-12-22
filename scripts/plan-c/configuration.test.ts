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
