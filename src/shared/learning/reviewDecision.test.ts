import {expect,it} from "vitest";
import {reviewDecision} from "./reviewDecision";

it("derives a decision from all original positions, including similarly named criteria",()=>{
  const criteria=[{rubric:"Repeat"},{rubric:"Repeat",criterionId:"bound",version:2}];
  const rows=criteria.map((criterion,index)=>({...criterion,index,passed:true,evidence:"Sample "+index}));
  expect(reviewDecision(criteria,rows)?.status).toBe("accepted");
  expect(reviewDecision(criteria,[rows[0],{...rows[1],passed:false}])?.status).toBe("needs_revision");
  for(const invalid of [
    [],[rows[0]],[rows[0],rows[0]],[rows[1],rows[0]],[...rows,rows[0]],
    [rows[0],{...rows[1],version:3}],[rows[0],{...rows[1],passed:"true"}],
    [rows[0],{...rows[1],evidence:" \t "}],[rows[0],{...rows[1],score:1}],
  ])expect(reviewDecision(criteria,invalid)).toBeUndefined();
});
