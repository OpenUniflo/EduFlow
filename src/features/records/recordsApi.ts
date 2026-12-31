import { apiRequest } from "@/shared/api/apiClient";
import type { RecordEventType, RecordRange, RecordsResponse } from "@/shared/learning/records";

export type RecordsRequest = {
  includeWithdrawn?:boolean;
  activity?:string;
  types: readonly RecordEventType[];
  courseId: string | null;
  range: RecordRange;
  timeZone: string;
  cursor?: string | null;
  limit?: number;
};

export function recordsPath(input: RecordsRequest): string {
  const params = new URLSearchParams({ resource: "records", range: input.range, tz: input.timeZone, limit: String(input.limit ?? 20) });
  if(input.activity)params.set("activity",input.activity);
  if(input.includeWithdrawn)params.set("history","1");
  if (input.types.length) params.set("types", input.types.join(","));
  if (input.courseId) params.set("courseId", input.courseId);
  if (input.cursor) params.set("cursor", input.cursor);
  return `/api/learner?${params.toString()}`;
}

export function fetchRecords(input: RecordsRequest): Promise<RecordsResponse> {
  return apiRequest<RecordsResponse>(recordsPath(input));
}

/** Reads every page of the current filter for browser-side CSV export. */
export async function fetchAllRecords(input: RecordsRequest, active=()=>true): Promise<RecordsResponse["events"]> {
  const byId = new Map<string, RecordsResponse["events"][number]>();
  let cursor: string | null = null;
  let total:number|undefined;
  while (active()) {
    const result = await fetchRecords({ ...input, cursor, limit: 50 });
    total??=result.resultTotal;
    if(!active() || total!==result.resultTotal) break;
    const before=byId.size;
    for (const event of result.events) byId.set(event.id, event);
    if (!result.hasMore && byId.size===total) return [...byId.values()];
    if (!result.hasMore || !result.nextCursor || before===byId.size || byId.size>=total) break;
    cursor = result.nextCursor;
  }
  throw Error("记录有更新，请刷新后重新导出。");
}

// Re-read the authorized timeline instead of caching submissions across route changes.
// Allow one extra page for records created while the learner was away.
export async function fetchRecordWindow(input: RecordsRequest, anchor: {id:string; count:number} | undefined, active:()=>boolean) {
  if (!anchor) return fetchRecords({...input,limit:10});
  let remaining=anchor.count+10;
  const events=new Map<string,RecordsResponse["events"][number]>();
  const cursors=new Set<string>();
  let cursor:string|undefined;
  while (true) {
    const missing = anchor.count-events.size;
    const limit=Math.min(50,remaining,missing>0 ? missing : 10);
    const page=await fetchRecords({...input,cursor,limit});
    remaining-=limit;
    for (const event of page.events) events.set(event.id,event);
    // A learner can scroll back up after loading several pages. Finding
    // the first visible row alone must not discard the rest of the window.
    const restored=events.has(anchor.id) && events.size>=Math.min(anchor.count,page.resultTotal);
    if (!active() || restored || !page.hasMore || !page.nextCursor ||
        cursors.has(page.nextCursor) || !remaining) return {...page,events:[...events.values()]};
    cursor=page.nextCursor;
    cursors.add(cursor);
  }
}
