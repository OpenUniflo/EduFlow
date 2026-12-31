/** Reuse the same capability decision for the course tree and the map. */
let graphics: boolean | undefined;
export function hasWebGL2() {
  if (typeof document === "undefined") return false;
  if (graphics === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      graphics = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      graphics = false;
    }
  }
  return graphics;
}
