import { atlasEnabled } from "../atlasVisibility";

// This controls synthetic social surfaces only, independently of data ownership.
export function showSocialPreview() {
  return atlasEnabled && import.meta.env.VITE_EDUFLOW_SOCIAL_PREVIEW === "true";
}
