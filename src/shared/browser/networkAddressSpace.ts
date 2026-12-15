export function browserNetworkAddressSpace(hostname: string): "local" | "loopback" | undefined {
  if (hostname === "localhost" || hostname.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(hostname) || hostname === "[::1]") return "loopback";
  if (hostname.endsWith(".local") || /^\[(?:f[cd]|fe[89ab])/i.test(hostname) ||
      /^(?:10\.\d+|192\.168|169\.254|172\.(?:1[6-9]|2[0-9]|3[01]))\.\d+\.\d+$/.test(hostname)) return "local";
}
