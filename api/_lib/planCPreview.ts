import { activeRelease } from "./http.js";

/** Historical name for course-rule selection, not proof of a deployment target.
 * The preview and isolated targets both use this same decision. */
export function planCPreview(env: NodeJS.ProcessEnv = process.env): boolean {
  return activeRelease(env).courses;
}
