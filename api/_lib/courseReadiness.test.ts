import { expect, it } from "vitest";
import { requireReviewedReadiness } from "./courseReadiness.js";

const gap = {node_id:"node",id:"criterion",version:1,title:"criterion",teaching:true,independent_check:false};
it("requires a review of the exact published scope and resource gaps", () => {
  const report={total:1,gaps:[gap],digest:"current"};
  for(const digest of [undefined,"stale"]) expect(()=>requireReviewedReadiness(report,digest)).toThrow();
  expect(()=>requireReviewedReadiness(report,"current")).not.toThrow();
  expect(()=>requireReviewedReadiness({...report,gaps:[]},undefined)).not.toThrow();
  expect(()=>requireReviewedReadiness({...report,total:0,gaps:[]},"current")).toThrow();
});
