import {expect,it} from "vitest";
import {chapterScope} from "./chapterScope";
import {classroomCourseRuntime} from "./courseCatalog";
import {linkedPractices,teachingOrder,type ClassCourseMap} from "./courseMap";
import {issuedCourseMap} from "./issuedCourseMap";
import {releaseIssues} from "./courseRelease";

function sample():ClassCourseMap {
  const map:ClassCourseMap={title:"Course",chapters:["visible","private"].map(id=>({
    id,title:id,nodes:[{id,title:id,content:id,materials:[{id,title:id,content:id}],tasks:[{id,title:id,required:true}]}],
  })),relations:[{id:"private",source:"private",target:"visible",strength:"soft"}]};
  map.teaching=teachingOrder(classroomCourseRuntime(map,"group","course",1));
  return map;
}

it("removes closed chapters from the entire edition including materials, teaching order and links",()=>{
  const map=sample();
  const scoped=chapterScope(map,["visible"]);
  expect(scoped.valid).toBe(true);
  expect([...scoped.tasks]).toEqual(["visible"]);
  expect(scoped.map.chapters).toEqual([map.chapters[0]]);
  expect(JSON.stringify(scoped.map)).not.toContain("private");
  expect(chapterScope(map,undefined).map).toBe(map);
  expect(map.chapters).toHaveLength(2);
  const source=map.chapters[0].nodes[0];
  source.practiceLinks=["private"];
  map.chapters[1].nodes[0].tasks[0].practiceOnly=true;
  expect(linkedPractices(map,source)).toEqual([{id:"private",title:"private",point:"private"}]);
  expect(JSON.stringify(chapterScope(map,["visible"]).map)).not.toContain("private");
  const issue={taskId:"private",title:"Task",revision:1,id:"delivery",publishedAt:"2026-01-01"};
  expect(issuedCourseMap(map,[issue],2).chapters[0].nodes[0].practiceLinks).toBeUndefined();
  const visible=issuedCourseMap(map,[issue],1);
  expect(linkedPractices(visible,visible.chapters[0].nodes[0])).toEqual([{id:"private",title:"Task",point:"private"}]);
  expect(source.practiceLinks).toEqual(["private"]);
});
it("fails closed for stale scope and hard prerequisites in hidden chapters",()=>{
  const map=sample();
  for(const scope of [[],["visible","visible"],["deleted"]]) expect(chapterScope(map,scope).valid).toBe(false);
  map.relations![0].strength="hard";
  expect(chapterScope(map,["visible"]).valid).toBe(false);
  expect(chapterScope(map,["private"]).valid).toBe(true);
  expect(chapterScope(map,["visible","private"]).valid).toBe(true);
});
it("never weakens a task spanning two chapters or silently removes an upstream input",()=>{
  const map=sample();
  const scoped=chapterScope(map,["visible"]);
  expect(releaseIssues(scoped.map,[{id:"visible",prerequisites:["private"]}])).not.toEqual([]);
  expect(releaseIssues(scoped.map,[{id:"visible",prerequisites:[],mode:"instruction",outputContract:{
    outputs:[],references:[{input:"answer",taskId:"private",outputId:"field",required:true}],
  }}])).not.toEqual([]);
  map.chapters[1].nodes[0].tasks.push({id:"visible",title:"visible"});
  expect(chapterScope(map,["visible"]).valid).toBe(false);
});
