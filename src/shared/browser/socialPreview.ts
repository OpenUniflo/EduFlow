// This controls synthetic social surfaces only, independently of data ownership.
export function showSocialPreview() {
  return import.meta.env.VITE_EDUFLOW_SOCIAL_PREVIEW === "true";
}
