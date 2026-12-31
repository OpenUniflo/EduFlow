// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { RecordsPage } from "@/features/records/pages/RecordsPage";
import { countEventsByType, summarizeEvents, type RecordEvent } from "@/shared/learning/records";
import { GlobalNav } from "./GlobalNav";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/apiClient", () => ({apiRequest:read}));

it("returns from Works to the same filtered records window using freshly authorized rows", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "scrollBy").mockImplementation(()=>{});
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const time = "2026-01-01T00:00:00Z";
  const events: RecordEvent[] = Array.from({length:20}, (_, i) => ({
    id: String(i), title:"记录 " + i, type:"reading", occurredAt:time, status:"read", links:[], meta:{},
  }));
  const summary = summarizeEvents(events, time, "UTC");
  read.mockImplementation(async (path: string) => {
    const params = new URL(path,"http://localhost").searchParams;
    const start = Number(params.get("cursor"));
    const end = start + Number(params.get("limit"));
    return {events:events.slice(start,end), summary, resultTotal:20, counts:countEventsByType(events), courses:[],
      nextCursor: end < 20 ? String(end) : null, hasMore:end < 20, scope:{from:time,to:time},
      filters:{range:params.get("range"), courseId:null, types:[], timeZone:"UTC"}};
  });
  try {
    await act(async()=>root.render(<MemoryRouter initialEntries={["/records?range=week"]}>
      <GlobalNav session={{userId:"student", name:"示例", role:"student", email:"s@example.test", capabilities:[], createdAt:time}} />
      <Routes>
        <Route path="/records" element={<RecordsPage owner="student"/>}/>
        <Route path="/works" element={<p>作品列表</p>}/>
      </Routes>
    </MemoryRouter>));
    const rows = () => host.querySelectorAll(".ef-rec-event-block").length;
    expect(rows()).toBe(10);
    await act(async()=>host.querySelector<HTMLButtonElement>(".ef-rec-more button")!.click());
    expect(rows()).toBe(20);
    await act(async()=>host.querySelector<HTMLAnchorElement>('[data-nav-id="works"]')!.click());
    expect(rows()).toBe(0);
    await act(async()=>host.querySelector<HTMLAnchorElement>('[data-nav-id="records"]')!.click());
    expect(rows()).toBe(20);
    expect(read.mock.calls[2][0]).toContain("range=week");
    expect(read.mock.calls[2][0]).toContain("limit=20");
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
