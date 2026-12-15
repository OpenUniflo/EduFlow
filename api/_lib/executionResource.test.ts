import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { observeAssistant } from "./executionResource";
import type { AssistantTurnTrace } from "./assistantModelUsage";

afterEach(() => vi.unstubAllEnvs());

it.skipIf(process.platform !== "linux")("persists the bound turn ID and marks disconnects", async () => {
  const dir = await mkdtemp(join(tmpdir(), "eduflow-resource-test-"));
  vi.stubEnv("EDUFLOW_RESOURCE_SPOOL", dir);
  const trace: AssistantTurnTrace = { ownerId: randomUUID(), turnId: randomUUID() };
  const actualId = randomUUID();
  try {
    await observeAssistant(trace, async () => {
      trace.turnId = actualId;
      trace.refreshResource?.();
    }, () => true);
    const [file] = await readdir(dir);
    const record = JSON.parse(await readFile(join(dir,file), "utf8"));
    expect(record).toMatchObject({execution: actualId, status: "interrupted", final: true});
    expect(record.rss_peak).toBeGreaterThan(0);
  } finally {
    await rm(dir, {recursive:true, force:true});
  }
});
