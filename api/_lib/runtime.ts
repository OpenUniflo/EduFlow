// Server-owned deployment flags. Hosted browser AI must not opt a learner
// into the offline release's different progress and eligibility rules.
export function usesBrowserAI(env: NodeJS.ProcessEnv = process.env) {
  return env.EDUFLOW_BROWSER_RUNTIME === "1" || env.VITE_EDUFLOW_BROWSER_RUNTIME === "true";
}

export function deploymentFeatures(env: NodeJS.ProcessEnv = process.env) {
  return {
    embeddingEnabled: env.EDUFLOW_EMBEDDING_ENABLED === "true",
    workflowFileMode: env.EDUFLOW_WORKFLOW_FILE_MODE === "local" ? "local" : "cloud",
  } as const;
}
