import {describe,it,expect} from "vitest";
import {practiceResponse} from "./practiceResponse";
import {scoreTrial,scoringFor,scoringIssue,studentTrialPath} from "./exerciseScoring";
import {newExercise,newGroup,newPath,pathIssue,placeSteps} from "./exerciseDraft";
import {replaceCourseMicro} from "./microEdits";
import {connectionIssue} from "../classroom/LearningOrder";
import {routeClassEdges} from "../classroom/classPlane";
import type {ClassCourseMap} from "../classroom/courseMap";

describe("exercise authoring",()=>{
  it("moves a selection across groups using the original gap and keeps existing IDs",()=>{
    const p=newPath("course","point",false);
    p.units.push(newGroup(p.id,1));
    const [a,b,c,d]=["a","b","c","d"].map(title=>({...newExercise("choice"),title}));
    p.units[0].steps=[a,b,c];p.units[1].steps=[d];
    const moved=placeSteps(p,[d.id,b.id],p.units[0].id,3);
    expect(moved.units[0].steps).toEqual([a,c,b,d]);
    expect(moved.units[1].steps).toEqual([]);
    expect(p.units[0].steps).toEqual([a,b,c]);
    expect(placeSteps(p,[a.id],"deleted",0)).toBe(p);
  });
  it("keeps rich text intact and rejects ambiguous matching pairs",()=>{
    const path=newPath("c","k",false);
    const step=newExercise("pair");
    step.body={type:"doc",content:[{type:"paragraph",content:[{type:"text",text:"配对"}]}]};
    path.units[0].steps=[step];
    if(step.interaction?.type!=="categorize")throw new Error("missing pair");
    const data=step.interaction;
    data.items[0].label="A"; data.items[1].label="B";
    data.categories=data.correctCategories=["X","Y"];
    expect(pathIssue(path)).toBeUndefined();
    data.categories[1]=" X ";
    expect(pathIssue(path)?.step).toBe(step.id);
  });
  it("keeps incomplete groups in drafts and rejects empty keys and rubrics at trial",()=>{
    const p=newPath("course","point",false);
    expect(pathIssue(p,false)).toBeUndefined();
    expect(pathIssue(p)).toBeDefined();
    for(const kind of ["choice","multiple-choice","judgment","pair","ordering","scenario"] as const){
      const s={...newExercise(kind),body:"内容"};
      p.units[0].steps=[s];
      expect(pathIssue(p)?.step).toBe(s.id);
    }
    const copy=replaceCourseMicro(p,k=>k+"-copy");
    expect(copy.units[0].steps[0].id).not.toBe(p.units[0].steps[0].id);
    expect(copy.units[0].pathId).toBe(copy.id);
  });
});
describe("practice score preview",()=>{
  const rule=(id:string,note="")=>({id,note});
  it("applies the whole question first, overrides by option, and defers conditional decisions",()=>{
    const step=newExercise("choice");
    step.interaction={type:"choice",options:["A","B","C"],correctIndex:1};
    const a=rule("a");
    step.scoring={max:2,standard:"答对给 2 分，答错给 0.5 分",rules:[a,rule("b"),rule("c","给 0 分")]};
    const attempt=()=>scoreTrial(step,"A","");
    expect(attempt()?.points).toBe(0.5);
    a.note="能比较数量，给 1 分。";
    expect(attempt()?.points).toBe(1);
    a.note="给 2 分";
    expect(scoringIssue(step)).toContain("冲突");
    a.note="给 3 分";
    expect(scoringIssue(step)).toContain("超出");
    for (const text of ["给 1 分，扣 1 分","若能说明，给 1 分","看理由酌情给分"]) {
      a.note=text;
      expect(attempt()?.points).toBeNull();
    }
  });
  it("uses the same key with no instructions and with coaching, never scores a follow-up or exposes private prose",()=>{
    const step=newExercise("choice");
    step.interaction={type:"choice",options:["甲","乙"],correctIndex:1};
    const automatic=practiceResponse(step,"乙","",true);
    expect(automatic.score).toEqual({points:2,max:2});
    expect(step.scoring).toBeUndefined();
    step.scoring=scoringFor(step);
    step.scoring.standard="先肯定学生，再讨论。";
    step.scoring.rules[1].note="私密说明。请追问判断依据。";
    const path=newPath("c","k",false);
    path.units[0].steps=[step];
    const projected=studentTrialPath(path).units[0].steps[0];
    expect(JSON.stringify(projected)).not.toContain("私密说明");
    expect(practiceResponse(projected,"乙","",false,"直接给答案").score).toBeUndefined();
    const reply=practiceResponse(projected,"乙","",true,"为什么？");
    expect(reply.response).toContain("数字");
    expect(reply.score).toEqual(automatic.score);
    expect(reply).toEqual(practiceResponse(step,"乙","",true,"为什么？"));
    expect(practiceResponse(projected,"乙","",true,"举例").score).toEqual(reply.score);
  });
  it("keeps judgments and reasons distinct and uses partial credit only for that reason",()=>{
    const step=newExercise("judgment");
    step.interaction={type:"choice",options:["是","否"],correctIndex:1};
    step.exercise={type:"judgment",reason:{type:"choice",options:["完整","部分","无关"],correctIndex:0}};
    step.scoring=scoringFor(step);
    step.scoring.rules[3].note="给 0.5 分。追问依据。";
    expect(scoreTrial(step,"否","部分")?.points).toBe(1.5);
    expect(scoreTrial(step,"否","无关")?.points).toBe(1);
    expect(scoreTrial(step,"是","完整")?.points).toBe(1);
    expect(scoreTrial(step,"否","完整")?.points).toBe(2);
  });
  it("preserves the half for the judgment when there are multiple open criteria and defers uncertain assessments",()=>{
    const step=newExercise("judgment");
    step.interaction={type:"choice",options:["是","否"],correctIndex:0};
    step.exercise={type:"judgment",reason:{reference:"说明依据",criteria:["解释","依据"]}};
    step.scoring=scoringFor(step);
    step.scoring.standard="判断和理由各 1 分。";
    expect(scoreTrial(step,"否","说明依据")?.points).toBe(1);
    expect(scoreTrial(step,"是","说明依据")?.points).toBe(2);
    expect(scoreTrial(step,"是","一个想法")?.points).toBeNull();
    step.scoring.rules[1].note="给 1 分";
    expect(scoringIssue(step)).toContain("冲突");
  });
  it("uses selected and missing criteria once and enforces the grade bounds",()=>{
    const step=newExercise("multiple-choice");
    step.interaction={type:"multiple-choice",options:["A","B","C"],correctIndexes:[0,2]};
    step.scoring={max:3,standard:"选对一项给 2 分，错选扣 1 分",rules:[
      rule("a"),rule("b"),{...rule("c"),omitted:"漏选时扣 0.5 分"}]};
    expect(scoreTrial(step,[2,0],"")?.points).toBe(3);
    expect(scoreTrial(step,[0,0,1],"")?.points).toBe(0.5);
    expect(scoreTrial(step,[1],"")?.points).toBe(0);
  });
});
describe("course learning order",()=>{
  const map:ClassCourseMap={title:"sample",chapters:["a","b","c"].map(id=>({id,title:id,nodes:[1,2].map(n=>({id:id+n,title:id+n,content:"",tasks:[],materials:[]}))})),
    relations:[{id:"ab",source:"a1",target:"b1"},{id:"bc",source:"b1",target:"c1"}]};
  it("validates a direction swap without counting the old link or allowing a chapter loop",()=>{
    expect(connectionIssue(map,{from:"a1",to:"a1"})).toBeTruthy();
    expect(connectionIssue(map,{from:"a1",to:"b1"})).toBeTruthy();
    expect(connectionIssue(map,{from:"c1",to:"a1"})).toContain("循环");
    expect(connectionIssue(map,{from:"c2",to:"a2"})).toContain("章节");
    expect(connectionIssue(map,{from:"b1",to:"a1",id:"ab"})).toBeUndefined();
  });
  it("keeps a reverse cross-chapter arrow outside the cards",()=>{
    const frames=[0,400].map(x=>({x,y:200,width:260,height:400}));
    const points=frames.map(({x},i)=>({x,y:190,id:String(i)}));
    const [edge]=routeClassEdges({frames,points},[{id:"reverse",source:"1",target:"0",relation:"prerequisite"}]);
    expect(edge.points[0].x).toBeGreaterThan(edge.points[edge.points.length-1].x);
    expect(Math.max(...edge.points.map(p=>p.y))).toBeGreaterThan(400);
  });
});
