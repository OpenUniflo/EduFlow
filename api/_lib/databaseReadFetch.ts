/** Self-hosted Supabase can serve PostgREST reads on the same loopback upstream
 * used by the gateway. The SDK still supplies the API key and user's JWT. */
export function databaseReadFetch(gatewayUrl: string, restUrl?: string): typeof fetch | undefined {
  if (!restUrl) return undefined;
  const gateway = new URL(gatewayUrl);
  const rest = new URL(restUrl);
  if (![gateway, rest].every(url => url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
    && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash)) {
    throw new Error("The direct database read endpoint requires local HTTP origins");
  }
  const prefix = gateway.origin + "/rest/v1/";
  return (input, init) => {
    const method = init?.method?.toUpperCase() ?? "GET";
    if ((method === "GET" || method === "HEAD") && (typeof input === "string" || input instanceof URL)) {
      const href = input.toString();
      if (href.startsWith(prefix)) return fetch(rest.origin + "/" + href.slice(prefix.length), init);
    }
    return fetch(input, init);
  };
}
