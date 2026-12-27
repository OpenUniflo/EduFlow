import { fork, type ChildProcess } from "node:child_process";
import { releaseHeader } from "../../src/shared/releaseContract.js";
import { request as httpRequest } from "node:http";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import type { VercelRequest, VercelResponse } from "@vercel/node";

let active = 0;
const waiting = new Set<() => void>();
async function acquire(response: VercelResponse) {
  if (active < 4) { active++; return true; }
  if (response.destroyed) return false;
  return new Promise<boolean>(resolve => {
    const cancel = () => { waiting.delete(wake);resolve(false); };
    const wake = () => { waiting.delete(wake);response.off("close",cancel);resolve(true); };
    waiting.add(wake);response.once("close",cancel);
  });
}
function release() {
  const next = waiting.values().next().value;
  if (next) next(); else active--;
}
export function isAssistantExecution(req: VercelRequest) {
  if (req.method !== "POST" || !req.body || typeof req.body !== "object") return false;
  return Array.isArray(req.body.messages) || ["plan-goal","course-creator-proposal","refine-goal","use-existing-course","prepare-course-brief"].includes(req.body.action);
}
interface Worker {
  child: ChildProcess;
  socket: string;
  owner: string;
  ready: Promise<void>;
}
const idle = new Map<Worker, NodeJS.Timeout>();
function retire(worker: Worker) {
  clearTimeout(idle.get(worker));
  idle.delete(worker);
  worker.child.kill();
}
function lease(entry: string, owner: string): Worker {
  for (const [worker, timer] of idle) {
    if (worker.owner === owner && worker.child.connected) {
      clearTimeout(timer);
      idle.delete(worker);
      return worker;
    }
  }
  // A free slot held by a different principal can be reclaimed immediately.
  if (idle.size + active > 4) {
    const oldest = idle.keys().next().value;
    if (oldest) retire(oldest);
  }
  const socket = join(process.env.EDUFLOW_TURN_SOCKET_DIR!,randomUUID()+".sock");
  const child = fork(entry,[socket],{execArgv:[],env:{...process.env,EDUFLOW_SINGLE_TURN:"1"},stdio:["ignore","inherit","inherit","ipc"]});
  const ready = new Promise<void>((resolve,reject) => {
    const timer = setTimeout(() => child.kill(),15000);
    const exit = () => { clearTimeout(timer); reject(new Error("Assistant worker unavailable")); };
    child.once("error",exit);
    child.once("exit",exit);
    child.once("message",message => {
      clearTimeout(timer);
      child.off("exit",exit);
      child.off("error",exit);
      if (message === "ready") resolve(); else reject(new Error("Unexpected assistant handshake"));
    });
  });
  const worker = {child,socket,owner,ready};
  child.once("exit",() => {
    clearTimeout(idle.get(worker));
    idle.delete(worker);
    void unlink(socket).catch(()=>{});
  });
  return worker;
}
async function forward(worker: Worker, req: VercelRequest, res: VercelResponse, received: number) {
  const data = Buffer.from(JSON.stringify(req.body));
  await new Promise<void>((resolve,reject) => {
    let abortTimer: NodeJS.Timeout | undefined;
    let finished = false;
    let drained = false;
    const settle = () => { if (finished && drained) { cleanup(); resolve(); } };
    const exit = () => { cleanup(); reject(new Error("Assistant worker disconnected")); };
    const done = (message: unknown) => { if (message === "done") { finished=true; settle(); } };
    const upstream = httpRequest({socketPath:worker.socket,path:"/api/assistant",method:"POST",agent:false,headers:{
      "content-type":"application/json","content-length":data.length,"x-eduflow-received-at":String(received),
      ...(req.headers[releaseHeader] ? {[releaseHeader]:req.headers[releaseHeader]}:{}),
      ...(req.headers.authorization ? {authorization:req.headers.authorization}:{}),
      ...(req.headers.cookie ? {cookie:req.headers.cookie}:{})
    }},reply => {
      if (res.destroyed) { reply.destroy(); return; }
      res.statusCode=reply.statusCode ?? 502;
      for (const [k,v] of Object.entries(reply.headers))
        if(v!==undefined && !["connection","transfer-encoding","keep-alive"].includes(k)) res.setHeader(k,v);
      res.flushHeaders();
      reply.on("error",()=>res.destroy());
      reply.pipe(res);
    });
    const close = () => {
      if (!res.writableFinished) {
        upstream.destroy();
        abortTimer=setTimeout(exit,60000).unref();
      }
      drained=true; settle();
    };
    worker.child.once("exit",exit);
    worker.child.on("message",done);
    res.once("close",close);
    upstream.once("error",e => {
      if (!res.destroyed || !upstream.socket) { cleanup(); reject(e); }
    });
    function cleanup() {
      clearTimeout(abortTimer);
      worker.child.off("exit",exit); worker.child.off("message",done); res.off("close",close);
    };
    upstream.end(data);
  });
}
export async function dispatchIsolated(req: VercelRequest, res: VercelResponse, owner: string): Promise<boolean> {
  const entry = process.env.EDUFLOW_TURN_RUNNER;
  if (!entry || process.env.EDUFLOW_SINGLE_TURN) return false;
  const received = Date.now()/1000;
  const waitingSince = performance.now();
  if (!await acquire(res)) return true;
  const queueMs = performance.now() - waitingSince;
  if (!res.destroyed) res.setHeader("Server-Timing","turn_queue;dur="+queueMs.toFixed(3));
  let worker: Worker | undefined;
  try {
    worker = lease(entry,owner);
    await worker.ready;
    if (!res.destroyed) await forward(worker,req,res,received);
    if (worker.child.connected) {
      const parked = worker;
      idle.set(parked,setTimeout(()=>retire(parked),120000).unref());
    }
    return true;
  } catch (e) {
    if (worker) retire(worker);
    if (!res.destroyed) throw e;
    return true;
  } finally { release(); }
}
