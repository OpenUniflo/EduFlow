import {describe,it,expect} from "vitest";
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
