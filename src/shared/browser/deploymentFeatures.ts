import { browserFirstRelease, browserRuntime } from "./release";

export interface DeploymentFeatures {
  browserModelSyncEnabled?: boolean;
  embeddingEnabled: boolean;
  workflowFileMode: "cloud" | "local";
}

// Hydration precedes mounting the account UI. Never opt a hosted browser
// into uploading files when its configuration is missing or out of date.
export const deployment: DeploymentFeatures = {
  browserModelSyncEnabled: false,
  embeddingEnabled: false,
  workflowFileMode: browserRuntime && !browserFirstRelease ? "local" : "cloud",
};

export function hydrateFeatures(features?: DeploymentFeatures) {
  deployment.browserModelSyncEnabled = features?.browserModelSyncEnabled === true;
  deployment.embeddingEnabled = features?.embeddingEnabled === true;
  if (features?.workflowFileMode === "local" || features?.workflowFileMode === "cloud") {
    deployment.workflowFileMode = features.workflowFileMode;
  }
}
