import { beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "@/shared/api/apiClient";
import { fetchAllRecords, fetchRecordWindow } from "./recordsApi";

vi.mock("@/shared/api/apiClient",()=>({apiRequest:vi.fn()}));
const request=vi.mocked(apiRequest);
const filter={types:["practice" as const],courseId:"course",range:"all" as const,timeZone:"Asia/Shanghai"};
const first={resultTotal:2,events:[{id:"first"}],hasMore:true,nextCursor:"next"};
beforeEach(()=>{request.mockReset();});

it("exports only a complete, consistently filtered snapshot across pages",async()=>{
  request.mockResolvedValueOnce(first).mockResolvedValueOnce({resultTotal:2,events:[{id:"second"}],hasMore:false});
  expect(await fetchAllRecords(filter)).toEqual([{id:"first"},{id:"second"}]);
  expect(request.mock.calls[1][0]).toContain("cursor=next");
  expect(request.mock.calls[1][0]).toContain("tz=Asia%2FShanghai");
});

it("does not hand back a truncated export or continue after account change",async()=>{
  request.mockResolvedValueOnce(first).mockResolvedValueOnce(first);
  await expect(fetchAllRecords(filter)).rejects.toThrow("刷新");
  let current=true;
  request.mockImplementationOnce(async()=>{current=false;return first;});
  await expect(fetchAllRecords(filter,()=>current)).rejects.toThrow("刷新");
  expect(request).toHaveBeenCalledTimes(3);
});

it("reopens a deep record using fresh filtered pages and keeps the next cursor",async()=>{
  request.mockResolvedValueOnce(first).mockResolvedValueOnce({...first,events:[{id:"first"},{id:"target"}],nextCursor:"older"});
  const result=await fetchRecordWindow(filter,{id:"target",count:60},()=>true);
  expect(result.events.map(event=>event.id)).toEqual(["first","target"]);
  expect(result.nextCursor).toBe("older");
  expect(request.mock.calls[0][0]).toContain("limit=50");
  expect(request.mock.calls[1][0]).toContain("cursor=next");
  expect(request.mock.calls[1][0]).toContain("courseId=course");
});

it("bounds missing-anchor reads and stops when leaving the account",async()=>{
  request.mockResolvedValue(first);
  await fetchRecordWindow(filter,{id:"missing",count:100},()=>false);
  expect(request).toHaveBeenCalledTimes(1);
  await fetchRecordWindow(filter,{id:"missing",count:100},()=>true);
  expect(request).toHaveBeenCalledTimes(3);
  await fetchRecordWindow(filter,undefined,()=>true);
  expect(request.mock.calls[3][0]).toContain("limit=10");
});

it("restores all loaded rows even when the first visible event is on an earlier page", async () => {
  request.mockResolvedValueOnce(first).mockResolvedValueOnce({resultTotal:2,events:[{id:"second"}],hasMore:false});
  const page = await fetchRecordWindow(filter, {id:"first",count:2}, ()=>true);
  expect(page.events.map(row=>row.id)).toEqual(["first", "second"]);
  expect(request.mock.calls[0][0]).toContain("limit=2");
});
