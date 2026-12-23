import type {CourseRuntimeData} from "@/features/course/runtime/courseRuntime";

export const nodes=["a","b"].map(id=>({id,title:"Point "+id,content:"Reading "+id,materials:[],
  tasks:[{id,title:"Task "+id,required:true,mode:"instruction" as const,practiceOnly:true,completionCriterion:"accepted" as const}]}));
export const map={title:"Sample course",chapters:[{id:"ch",title:"Stage",nodes},
  {id:"repeat",title:"Repeat",nodes:[nodes[0]]}],relations:[]};
export const runtime={editionMap:map,course:{id:"course",title:map.title,lifecycle:"published",courseType:"standard"},
  chapters:map.chapters.map(({id,title},order)=>({id,title,order})),
  lessons:[{id:"lesson",chapterId:"ch",order:0},{id:"other",chapterId:"repeat",order:1}],
  curriculumCoverages:[...nodes,nodes[0]].map(({id},order)=>({id:"position-"+order,nodeId:id,lessonId:order===2?"other":"lesson",order})),
  assignments:nodes.map((node,order)=>({...node.tasks[0],order,pointPlacement:{nodeId:node.id,required:true}})),
  assignmentCoverages:[],assignmentDependencies:[],materials:[],materialKnowledgeCoverages:[],revision:"sample"} as unknown as CourseRuntimeData;
export const graph={nodes,edges:[]};
export const account={userId:"sample",role:"student"};
export const state={assignmentStates:{a:{status:"submitted"}}};
export const grant={id:"access-sample",classId:"sample-class",className:"Sample class",courseId:"course",courseTitle:map.title,
  publishedAt:"2026-01-01",deliveredAt:"2026-01-01",revision:1};
export const deliveries=nodes.map(({id})=>({...grant,id:"delivery-"+id,taskId:id,title:"Task "+id,roundNumber:1,
  latest:id==="a"?{status:"submitted",created_at:grant.publishedAt}:null}));
export const uses=[{source_task:"a",target_task:"b",basis:"text"}];
export const inputs={
  "platform-connections":{uses},
  mine:{deliveries,access:[grant]},
  "course-map":{map,revision:1,learning:["a"],learned:[],optional:[],pending:[],awaitingReview:["a"],waits:{a:"review"},
    connections:[{source:"a",target:"b",sourceTask:"a",targetTask:"b",basis:"text"}]},
};
