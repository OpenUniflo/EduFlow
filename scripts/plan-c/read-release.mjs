// Used by the fixed-loopback workflow tools, or inside an already selected
// application's browser page. It is not a transport for signed or external URLs.
export async function readReleaseHeaders(loopback = false) {
  const base = loopback ? "http://127.0.0.1:5173" : location.origin;
  const result = await fetch(new URL("/api/learner?resource=release", base), {
    ...(loopback ? {credentials: "omit"} : {credentials: "same-origin", mode: "same-origin"}),
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12000)
  });
  const release = result.ok && await result.json();
  const token = result.headers.get("x-eduflow-release");
  const classic = release?.mode === "classic" && !release.courses && token === "classic";
  if (!classic && (!release?.courses || !["preview", "isolated"].includes(release.mode) || !token ||
      loopback && release.target !== "local")) throw Error("Incompatible EduFlow release");
  const root = classic ? "/api/" : "/api/paired/";
  const learner = classic ? root : root + "learner?resource=";
  const query = classic ? "?" : "&";
  return {
    headers: classic ? {} : { "x-eduflow-release": token },
    paths: {
      workflows: root + "workflows?", assistant: root + "assistant?",
      courses: classic ? "/api/courses" : root + "course?resource=courses",
      progress: learner + "progress", micro: learner + "micro",
      navigation: learner + "navigation" + query, learning: learner + "learning" + query
    }
  };
}
