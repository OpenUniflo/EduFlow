import {expect,it} from "vitest";
import {courseGroups} from "./courseGroups";
it("A66 groups one independent and two class grants by course, never by title",()=>{
  const scopes=["self","one","two"].map((scope,revision)=>({courseId:"id",courseTitle:"Same",scope,revision}));
  const other={...scopes[0],courseId:"other"};
  const groups=courseGroups([...scopes,other]);
  expect(groups.map(g=>g.id)).toEqual(["id","other"]);
  expect(groups[0].items).toEqual(scopes);
  expect(courseGroups(scopes.filter(item=>item.scope!=="one"))[0].items).toEqual([scopes[0],scopes[2]]);
});

it("A62 only resolves an authorized requested submission, including earlier withdrawn history",async()=>{
  const {selectedSubmission}=await import("./submissionHistory");
  const rows=[{id:"latest",withdrawn:true},{id:"prior",withdrawn:false}];
  const find=(id?:string)=>selectedSubmission(rows,r=>r.id,r=>r.withdrawn,id);
  expect(find()).toBe(rows[1]);
  expect(find("latest")).toBe(rows[0]);
  expect(find("missing")).toBeUndefined();
  expect(find("")).toBeUndefined();
});
