// Server-owned deployment flags. Hosted browser AI must not opt a learner
// into the offline release's different progress and eligibility rules.
export function usesBrowserAI(env: NodeJS.ProcessEnv = process.env) {
  return env.EDUFLOW_BROWSER_RUNTIME === "1" || env.VITE_EDUFLOW_BROWSER_RUNTIME === "true";
}

// Existing AWS bundles set only the legacy server flag. Hosted releases opt in
// independently, without changing assignment eligibility or progress storage.
export function allowsBrowserModelSync(env: NodeJS.ProcessEnv = process.env) {
  const enabled = env.EDUFLOW_BROWSER_MODEL_SYNC === undefined
    ? env.EDUFLOW_BROWSER_RUNTIME === "1"
    : env.EDUFLOW_BROWSER_MODEL_SYNC === "1";
  return enabled && /^[a-f0-9]{64}$/i.test(env.EDUFLOW_BROWSER_MODEL_STORAGE_KEY ?? "");
}

export function deploymentFeatures(env: NodeJS.ProcessEnv = process.env) {
  return {
    browserModelSyncEnabled: allowsBrowserModelSync(env),
    embeddingEnabled: env.EDUFLOW_EMBEDDING_ENABLED === "true",
    workflowFileMode: env.EDUFLOW_WORKFLOW_FILE_MODE === "local" ? "local" : "cloud",
  } as const;
}
