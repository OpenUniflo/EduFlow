export type AuthDestination = { pathname: string; search?: string; hash?: string; state?: unknown };

export function authGateState(destination: AuthDestination) {
  const { pathname, search = "", hash = "", state } = destination;
  const from = { pathname, search, hash };
  if (state && typeof state === "object" && "readingOwner" in state && typeof state.readingOwner === "string")
    return { from, resumeOwner: state.readingOwner };
  return { from };
}

export function resolveAuthRedirect(state: unknown, userId?: string) {
  if (!state || typeof state !== "object" || !("from" in state)) return "/";
  // Returning to a reading visit or local brief can resume work for its original owner.
  // Check both form sign-in and session restoration after a login-page reload.
  if (("resumeLocalBrief" in state || "resumeOwner" in state) &&
      (!userId || !("resumeOwner" in state) || state.resumeOwner !== userId)) return "/";
  const from = (state as { from?: unknown }).from;
  if (!from || typeof from !== "object" || !("pathname" in from)) return "/";
  const pathname = String((from as { pathname: unknown }).pathname);
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\\")) return "/";
  const search = "search" in from ? String((from as { search?: unknown }).search ?? "") : "";
  const hash = "hash" in from ? String((from as { hash?: unknown }).hash ?? "") : "";
  return `${pathname}${search}${hash}`;
}
