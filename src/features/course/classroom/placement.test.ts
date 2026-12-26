import {expect,it} from "vitest";
import {courseLocation,selectPlacement} from "./courseSurface";
import {submittedRun} from "@/shared/learning/practiceLifecycle";

it("A54/A67 preserves the selected chapter across a round trip and fails closed for stale or ambiguous addresses",()=>{
  const node={id:"p",title:"Point",content:"",tasks:[],materials:[]};
  const map={title:"Course",relations:[],chapters:["a","b"].map(id=>({id,title:id,nodes:[{...node}]}))};
  for(const key of ["p","Point"]){
    const params=new URLSearchParams({point:key});
    expect(courseLocation(map,params).choices).toHaveLength(2);
    expect(courseLocation(map,params).point).toBeUndefined();
    params.set("chapter","b");
    expect(courseLocation(map,params).point).toBe(map.chapters[1].nodes[0]);
    selectPlacement(params,map,"p");
    expect(courseLocation(map,new URLSearchParams(String(params))).chapterId).toBe("b");
    params.set("chapter","unknown");
    expect(courseLocation(map,params).missing).toBe(true);
  }
  const lessons=["one","two"].map((id,order)=>({courseId:"course",id,order,chapterId:"a",title:id}));
  const repeated={...map,teaching:{
    lessons,curriculumCoverages:lessons.map(l=>({courseId:l.courseId,id:"pos-"+l.id,lessonId:l.id,
      order:0,nodeId:"p",role:"introduce" as const})),
    curriculumSequences:[],assignments:[],assignmentCoverages:[],assignmentDependencies:[],
  }};
  const url=new URLSearchParams({point:"p",chapter:"a"});
  const selected=courseLocation(repeated,url);
  expect(selected.choices).toHaveLength(2);
  selectPlacement(url,repeated,"p",selected.choices[1]);
  expect(courseLocation(repeated,new URLSearchParams(String(url))).selected)
    .toMatchObject({chapterId:"a",lessonId:"two",positionId:"pos-two"});
  url.set("position","pos-one");
  expect(courseLocation(repeated,url).missing).toBe(true);
});
it("A09 never substitutes the first authorized run for an explicit run",()=>{
  const runs=["A","B","C"].map(runId=>({runId}));
  expect(submittedRun(runs,null)).toBe(runs[0]);
  expect(submittedRun(runs,"B")).toBe(runs[1]);
  for(const id of ["","private","missing"])expect(submittedRun(runs,id)).toBeUndefined();
});
