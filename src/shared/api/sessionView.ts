import { supabaseClient } from "./supabaseClient";

// The SDK session is shared between tabs. This tab's mounted account can
// only restrict its use, never provide a session or authorize a request.
let view: { owner: string | null; requests: AbortController } | undefined;

export function bindSessionView(owner: string | null) {
  if (view?.owner === owner) return;
  const previous = view;
  view = { owner, requests: new AbortController() };
  previous?.requests.abort();
}

export function sessionViewOwner() {
  return view?.owner;
}

export function sessionViewSignal(caller?: AbortSignal | null) {
  const current = view?.requests.signal;
  return current && caller ? AbortSignal.any([current, caller]) : current ?? caller;
}

export async function sessionForView() {
  const current = view;
  // An open login form stays anonymous when a different tab signs in.
  if (current?.owner === null) return null;
  const { data } = await supabaseClient.auth.getSession();
  current?.requests.signal.throwIfAborted();
  if (current && current.owner !== data.session?.user.id) {
    throw new DOMException("登录账号已变更。", "AbortError");
  }
  return data.session;
}

export async function sessionViewHeaders(): Promise<Record<string, string>> {
  const current = await sessionForView();
  return current?.access_token ? { Authorization: `Bearer ${current.access_token}` } : {};
}
