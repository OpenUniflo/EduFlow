import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { AssistantTurnTrace } from "./assistantModelUsage.js";

function cpu() {
  const u = process.cpuUsage();
  return u.user + u.system;
}
function host() {
  const ticks = readFileSync("/proc/stat","utf8").split("\n",1)[0].trim().split(/\s+/).slice(1,9).map(Number);
  const memory = readFileSync("/proc/meminfo","utf8");
  const kib = (k: string) => Number(memory.match(new RegExp("^"+k+":\\s+(\\d+)", "m"))?.[1]);
  return {ticks, used: (kib("MemTotal")-kib("MemAvailable"))*1024};
}
/** Files contain counters and server-resolved identities only. A separate service acknowledges final records. */
export async function observeAssistant<T>(trace: AssistantTurnTrace, fn: () => Promise<T>, disconnected: () => boolean) {
  const dir = process.env.EDUFLOW_RESOURCE_SPOOL;
  if (!dir || process.platform !== "linux") return fn();
  const id = randomUUID();
  const isolated = process.env.EDUFLOW_SINGLE_TURN === "1";
  const started = Date.now()/1000;
  const firstCpu = isolated ? Number(process.env.EDUFLOW_TURN_BASE_CPU ?? 0) : cpu();
  const initialRss = process.memoryUsage.rss();
  let peak = isolated && firstCpu === 0 ? Math.max(initialRss,process.resourceUsage().maxRSS*1024) : initialRss;
  let lastHost: ReturnType<typeof host> | undefined;
  let firstHost: ReturnType<typeof host> | undefined;
  let hostPeak = 0;
  let warned = false;
  const capture = (final: boolean, status = "running") => {
    try {
      const rss = process.memoryUsage.rss();
      peak = Math.max(peak,rss);
      lastHost = host();
      firstHost ??= lastHost;
      hostPeak = Math.max(hostPeak,lastHost.used);
      const row = {
        span: id, surface: "assistant", execution: trace.turnId, session: trace.sessionId ?? null, owner: trace.ownerId,
        pid: process.pid, received: Number(process.env.EDUFLOW_RECEIVED_AT) || started, started, observed: Date.now()/1000, final, status, scope: isolated ? "single_turn_process" : "shared_api_process",
        cpu_us: cpu()-firstCpu, rss_start: initialRss, rss_peak: peak,
        rss_end: rss, host_start: firstHost.ticks, host_end: lastHost.ticks, host_mem_peak: hostPeak
      };
      const path = join(dir,id+".json");
      writeFileSync(path+".new",JSON.stringify(row),{mode:0o600}); renameSync(path+".new",path);
    } catch { if (!warned) { warned=true; console.error("assistant_resource_capture_unavailable",id); } }
  };
  trace.refreshResource = () => capture(false);
  capture(false);
  const timer = setInterval(()=>capture(false),1000);timer.unref();
  const memoryTimer = setInterval(() => { peak = Math.max(peak,process.memoryUsage.rss()); }, 100);memoryTimer.unref();
  try { const result=await fn();capture(true,disconnected() ? "interrupted" : "finished");return result; }
  catch (error) {capture(true,"failed");throw error;}
  finally { clearInterval(memoryTimer); clearInterval(timer); delete trace.refreshResource; }
}
