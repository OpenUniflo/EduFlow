import { beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "@/shared/api/apiClient";
import { fetchAllRecords } from "./recordsApi";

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
