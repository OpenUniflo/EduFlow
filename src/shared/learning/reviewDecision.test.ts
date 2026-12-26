import {expect,it} from "vitest";
import {receiptReview} from "./practiceLifecycle";
import {reviewDecision} from "./reviewDecision";

it("requires complete frozen criteria from the receipt's own format before grading or supplementing",()=>{
  for(const scope of ["class","platform","action","invitation"] as const){
    const check=(criteria:unknown,status="submitted")=>receiptReview({scope,status,current:true,criteria,
      hasQuestion:true,resultAvailable:true,standardsAvailable:true});
    const valid=scope==="class"?["Original"]:[{rubric:"Original"},{rubric:"Bound",criterionId:"goal",version:1}];
    expect(check(valid).canGrade).toBe(true);
    for(const malformed of [
      {},null,[],["Original",{rubric:"Another"}],[" "],[{rubric:" "}],[{rubric:"Original",extra:true}],
      [{rubric:"Incomplete",version:1}],[{rubric:"Incomplete",criterionId:"goal"}],
      [{rubric:"Bound",criterionId:"goal",version:0}],[{rubric:"Bound",criterionId:"goal",version:"1"}],
      scope==="class"?[{rubric:"Original"}]:["Original"],
    ]){
      expect(check(malformed)).toMatchObject({access:"history",canGrade:false,missing:["原验收标准"]});
      expect(check(malformed,"accepted").canSupplement).toBe(false);
    }
  }
});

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
