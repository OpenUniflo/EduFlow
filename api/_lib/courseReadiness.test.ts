import { expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { courseReadiness, requireReviewedReadiness } from "./courseReadiness.js";

const gap = {node_id:"node",id:"criterion",version:1,title:"criterion",teaching:true,independent_check:false};
it("requires a review of the exact published scope and resource gaps", () => {
  const report={total:1,gaps:[gap],digest:"current"};
  for(const digest of [undefined,"stale"]) expect(()=>requireReviewedReadiness(report,digest)).toThrow();
  expect(()=>requireReviewedReadiness(report,"current")).not.toThrow();
  expect(()=>requireReviewedReadiness({...report,gaps:[]},undefined)).not.toThrow();
  expect(()=>requireReviewedReadiness({...report,total:0,gaps:[]},"current")).toThrow();
});


it("counts mapped work as an assessment and keeps unmapped standards visible", async () => {
  const work = [{ assignmentId: "exercise", title: "Exercise", position: 0, rubric: "Explain the result" }];
  const uncovered = { ...gap, work: [] };
  const rows = [uncovered, { ...gap, id: "covered", work }];
  const query = { order: () => query, range: async () => ({ data: rows, error: null }) };
  const db = { rpc: (name: string) => {
    expect(name).toBe("course_assessment_readiness");
    return query;
  } } as unknown as SupabaseClient;
  const report = await courseReadiness(db, "course", false);
  expect(report).toMatchObject({ total: 2, teaching: 2, independentChecks: 0, works: 1, gaps: [uncovered] });
});
