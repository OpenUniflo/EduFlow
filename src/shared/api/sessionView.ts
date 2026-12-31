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

/** Capture the view before starting the SDK read. Its result can then be
 * checked and used in the same turn, without a second asynchronous gap. */
export function beginSessionRead() {
  const current = view;
  // A guest stays anonymous until the shell has verified and bound a new account.
  const request = current?.owner === null ? null : supabaseClient.auth.getSession();
  function checked(result: Awaited<typeof request>) {
    current?.requests.signal.throwIfAborted();
    if (!result) return null;
    if (current && current.owner !== result.data.session?.user.id) {
      throw new DOMException("登录账号已变更。", "AbortError");
    }
    return result.data.session;
  }
  return { request, checked };
}

export async function sessionForView() {
  const read = beginSessionRead();
  return read.checked(await read.request);
}

export async function sessionViewHeaders(): Promise<Record<string, string>> {
  const current = await sessionForView();
  return current?.access_token ? { Authorization: `Bearer ${current.access_token}` } : {};
}
