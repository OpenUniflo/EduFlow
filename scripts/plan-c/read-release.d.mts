export function readReleaseHeaders(loopback?: boolean): Promise<{
  headers: Record<string, string>;
  paths: Record<"workflows" | "assistant" | "courses" | "progress" | "micro" | "navigation" | "learning", string>;
}>;
