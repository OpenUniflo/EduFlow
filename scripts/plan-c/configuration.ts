import { pathToFileURL } from "node:url";
import { readEmbeddingEnvironment,readLlmEnvironment,readServerEnvironment } from "../../api/_lib/env.js";
import { activeRelease } from "../../api/_lib/http.js";
import { deploymentFeatures } from "../../api/_lib/runtime.js";

// Inspect only the process executing this command. No remote probes, values,
// credential lengths or raw validation exceptions in the report.
function valid(read:()=>unknown) {
  try {read();return true;} catch {return false;}
}
export function previewConfiguration(env:NodeJS.ProcessEnv) {
  const publicSecret=Object.keys(env).some(k=>/^VITE_.*(API_KEY|SECRET_KEY|SERVICE_ROLE_KEY|MODEL_STORAGE_KEY)$/.test(k) && !!env[k]);
  const hostedModel=valid(()=>readLlmEnvironment(env)) ? "configured" :
    ["LLM_PROVIDER","LLM_BASE_URL","LLM_API_KEY","LLM_MODEL"].some(k=>env[k]) ? "incomplete" : "unset";
  const embedding=!deploymentFeatures(env).embeddingEnabled ? "disabled" :
    valid(()=>readEmbeddingEnvironment(env)) ? "configured" : "incomplete";
  const supabase=valid(()=>readServerEnvironment(env)) && !!env.SUPABASE_URL && env.SUPABASE_URL===env.VITE_SUPABASE_URL;
  let preview:"disabled"|"enabled"|"mismatch"="disabled";
  let isolated = false;
  try {
    const { mode } = activeRelease(env);
    if (mode === "preview") preview = "enabled";
    isolated = mode === "isolated";
  } catch { preview="mismatch"; }
  return {preview,isolated,supabase,publicSecret,hostedModel,embedding,
    browserModel:env.VITE_EDUFLOW_BROWSER_RUNTIME==="true" || env.VITE_EDUFLOW_BROWSER_FIRST==="true"};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const report=previewConfiguration(process.env);
  console.log(JSON.stringify(report,null,2));
  if(report.publicSecret || report.preview==="mismatch" ||
    ((report.preview==="enabled" || report.isolated) && !report.supabase) || report.embedding==="incomplete" ||
    (process.argv.includes("--require-model") && report.hostedModel!=="configured")) process.exitCode=1;
}
