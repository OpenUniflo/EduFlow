import { browserFirstRelease } from "@/shared/browser/release";
import { beforeEach, describe, expect, it, vi } from "vitest";

const saveLocal = vi.hoisted(() => vi.fn());
vi.mock("@/shared/browser/accountStore", async importOriginal => {
  const original = await importOriginal<typeof import("@/shared/browser/accountStore")>();
  return { ...original, updateAccountData: (...args: Parameters<typeof original.updateAccountData>) =>
    args[1] === "micro-progress" ? saveLocal(...args) : original.updateAccountData(...args) };
});
beforeEach(() => { saveLocal.mockReset(); });
const apiRequest = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/apiClient", () => ({ apiRequest }));

import { ApiMicroLearningRepository } from "./ApiMicroLearningRepository";

const payload = {
  paths: [{ id: "path", knowledgeId: "knowledge", scope: "global", title: "Public Micro", mode: "learn", estimatedMinutes: 2, required: true, status: "published", units: [{ id: "unit", pathId: "path", title: "Unit", position: 0, estimatedMinutes: 2, required: true, steps: [{ id: "step", kind: "check", title: "Check", body: "Question", interaction: { type: "choice", options: ["A", "B"], correctIndex: 0 } }] }] }],
  pathProgress: [], unitProgress: []
};

describe("anonymous Micro Learning", () => {
  beforeEach(() => { apiRequest.mockReset(); apiRequest.mockResolvedValueOnce(payload).mockResolvedValue({ correct: true, completed: false }); });

  it("keeps start and completion progress in memory without a durable start write", async () => {
    const repository = new ApiMicroLearningRepository();
    await repository.hydrate();
    await repository.start("path");
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(repository.getPathProgress("path")?.status).toBe("in_progress");
    const result = await repository.completeStep("path", "unit", "step", "A");
    expect(result).toEqual({ correct: true, completed: true });
    expect(repository.getPathProgress("path")?.status).toBe("completed");
    if (browserFirstRelease) expect(apiRequest).toHaveBeenCalledTimes(1);
    else expect(apiRequest).toHaveBeenLastCalledWith("/api/micro", expect.objectContaining({ method: "POST" }));
    expect(saveLocal).not.toHaveBeenCalled();
  });
});

describe("learning session isolation",()=>{
  it("discards late starts even after logging back into the same account",async()=>{
    const repository=new ApiMicroLearningRepository();
    apiRequest.mockReset().mockResolvedValue(payload);
    await repository.hydrate("a");
    let resolve!:(value:unknown)=>void;
    (browserFirstRelease ? saveLocal : apiRequest).mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
    const start=repository.start("path");
    if (browserFirstRelease) expect(saveLocal).toHaveBeenCalledWith("a","micro-progress",expect.any(Function));
    repository.resetAuthenticatedState();
    await repository.hydrate("a");
    const notify = vi.fn();
    const unsubscribe = repository.subscribe(notify);
    resolve({progress:{pathId:"path",status:"in_progress"}});
    await start;
    unsubscribe();
    expect(notify).not.toHaveBeenCalled();
    expect(repository.getPathProgress("path")).toBeUndefined();
  });
  it("binds an attempt to the original account and revision and ignores its late response",async()=>{
    const repository=new ApiMicroLearningRepository();
    apiRequest.mockReset().mockResolvedValue({...payload,paths:[{...payload.paths[0],revision:3}]});
    await repository.hydrate("a");
    let resolve!:(value:unknown)=>void;
    (browserFirstRelease ? saveLocal : apiRequest).mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
    const done=repository.completeStep("path","unit","step","A");
    if (browserFirstRelease) {
      expect(saveLocal).toHaveBeenCalledWith("a","micro-progress",expect.any(Function));
      expect(apiRequest).toHaveBeenCalledTimes(1);
    } else {
      // Preview consults the account outbox before dispatching the request.
      await vi.waitFor(() => expect(apiRequest).toHaveBeenCalledTimes(2));
      expect(JSON.parse(apiRequest.mock.calls[1][1].body)).toMatchObject({expectedUserId:"a",expectedRevision:3});
    }
    await repository.hydrate("b");
    const notify = vi.fn();
    const unsubscribe = repository.subscribe(notify);
    resolve({correct:true,completed:true,pathProgress:{pathId:"path",status:"completed"}});
    expect(await done).toEqual({correct:false,completed:false});
    unsubscribe();
    expect(notify).not.toHaveBeenCalled();
    expect(repository.getPathProgress("path")).toBeUndefined();
    expect(apiRequest).toHaveBeenCalledTimes(browserFirstRelease ? 2 : 3);
  });
});

it("loads exact issued paths, clears private bodies on failure and ignores previous viewers", async()=>{
  const repo=new ApiMicroLearningRepository();
  const privatePath={...payload.paths[0],classEdition:true,scope:"course",courseId:"c",id:"private",revision:1,title:"Private"};
  const issued={...payload,viewer:"student",paths:[...payload.paths,privatePath]};
  apiRequest.mockReset().mockResolvedValueOnce(payload).mockResolvedValueOnce(issued)
    .mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(issued);
  await repo.hydrate("student");
  await repo.refreshIssued("student",[privatePath]);
  const read=()=>repo.getPath("knowledge",{courseId:"c",pathId:"private"});
  if (browserFirstRelease) {
    expect(read()).toBeNull();
    expect(repo.listPathsForKnowledge("knowledge")).toEqual(payload.paths);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    await expect(repo.hydrate("other")).rejects.toThrow("学习账号");
    expect(read()).toBeNull();
    return;
  }
  expect(read()?.title).toBe("Private");
  expect(repo.getPath("knowledge",{courseId:"c"})?.id).toBe("path");
  await expect(repo.refreshIssued("student")).rejects.toThrow("offline");
  expect(read()).toBeNull();
  expect(repo.listPathsForKnowledge("knowledge")).toEqual(payload.paths);
  await expect(repo.hydrate("other")).rejects.toThrow("学习账号");
  await repo.refreshIssued("student",[privatePath]);
  expect(read()).toBeNull();
  expect(apiRequest).toHaveBeenCalledTimes(4);

  apiRequest.mockReset().mockResolvedValueOnce(issued);
  await repo.hydrate("student");
  await repo.refreshIssued("student",[privatePath]);
  expect(apiRequest).toHaveBeenCalledTimes(1);
  const revised={...privatePath,revision:2,title:"Updated"};
  apiRequest.mockResolvedValueOnce({...issued,paths:[revised]});
  await repo.refreshIssued("student",[revised]);
  expect(read()).toEqual(revised);
  await repo.refreshIssued("student",[revised]);
  expect(apiRequest).toHaveBeenCalledTimes(2);

  let finish!:(value:unknown)=>void;
  apiRequest.mockImplementationOnce(()=>new Promise(done=>{finish=done;})).mockResolvedValueOnce({...payload,viewer:"other"});
  const delayed=repo.refreshIssued("student",[{id:"private",revision:3}]);
  await repo.hydrate("other");
  finish(issued);
  await delayed;
  expect(read()).toBeNull();
  expect(apiRequest).toHaveBeenCalledTimes(4);
});
