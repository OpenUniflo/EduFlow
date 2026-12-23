import {assignmentEligibility} from "@/shared/learning/assignmentEligibility";
import {inputOperation} from "../learningPoints/outputContract";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import {classPointProgress} from "./classPointProgress";
import {issuedCourseMap} from "./issuedCourseMap";
import {studentPractice} from "./studentPractice";
import type {ClassCourseMap} from "./courseMap";
import type {CourseAccess,IssuedMicro} from "./courseRelease";
import type {PracticeSubmissionStatus,PracticeTask,StudentDelivery} from "./model";

export type SimulationFacts={
  tasks?:Record<string,"pending"|"ready"|PracticeSubmissionStatus>;
  points?:Record<string,"learned"|"mastered"|undefined>;
  completed?:Record<string,boolean>;
  inputs?:Record<string,boolean>;
};

export function draftTask(runtime:CourseRuntimeData,map:ClassCourseMap,id:string):PracticeTask|undefined {
  const a=runtime.assignments.find(t=>t.id===id);
  if(!a)return;
  const settings=a.mode==="instruction"?{minimumRuns:0,cases:[]}:a.classPractice;
  if(!settings)return;
  const covered=map.chapters.flatMap(c=>c.nodes).filter(n=>n.tasks.some(t=>t.id===id));
  return {...a,...settings,courseTitle:map.title,workflowTemplateId:a.workflowTemplateId??"",
    practicePointId:a.pointPlacement?.nodeId,
    knowledge:a.pointPlacement?[]:[...new Map(covered.map(n=>[n.id,{id:n.id,title:n.title}])).values()],
    prerequisites:runtime.assignmentDependencies.filter(d=>d.targetAssignmentId===id && d.strength==="hard").map(d=>d.sourceAssignmentId),
    materials:[...new Map(covered.flatMap(n=>n.materials.map(m=>[m.id,m] as const))).values()]};
}

// The only synthetic facts are supplied here. No actor, clock, receipt,
// learner repository, workflow runner or write client from the real account.
export function simulateCourse(snapshot:ClassCourseMap,available:PracticeTask[],courseId:string,revision:number,
  paths:Omit<IssuedMicro,"started"|"completedAt">[],facts:SimulationFacts) {
  const publishedAt=new Date(0).toISOString();
  const grant:CourseAccess={id:"preview",classId:"preview",className:"只读预览",revision,publishedAt,courseId,courseTitle:snapshot.title,
    readings:Object.fromEntries(Object.entries(facts.completed??{}).filter(([,done])=>done).map(([key])=>[key,1])),
    micro:paths.map(p=>({...p,started:false,completedAt:p.available && facts.completed?.[p.pointId]?1:undefined}))};
  const rows:StudentDelivery[]=available.flatMap(task=>{
    const status=facts.tasks?.[task.id];
    if(status==="pending")return [];
    return [{...grant,id:task.id,taskId:task.id,title:task.title,started:!!status && status!=="ready",
      latest:!status || status==="ready"?null:{id:task.id,created_at:publishedAt,status,
        reviewed_at:status==="accepted"?publishedAt:null,feedback:null,
        metrics:{cases:0,runs:0,missingReceipts:0,tokens:null,calls:0,medianMs:0}}}];
  });
  const mastered=new Set(Object.keys(facts.points??{}).filter(id=>facts.points?.[id]==="mastered"));
  const acquired=new Set(Object.keys(facts.points??{}).filter(id=>facts.points?.[id]));
  const progress=classPointProgress("preview",grant,snapshot,rows,revision,acquired,mastered);
  const map=issuedCourseMap(snapshot,rows,revision,revision);
  const practice=studentPractice(map,grant,rows,revision,revision);
  const taskStates=new Map(practice.steps.map(t=>[t.taskId,t.stateLabel??"待完成"]));
  function eligibility(task:PracticeTask) {
    const ids=task.practicePointId?[task.practicePointId]:task.knowledge.map(p=>p.id);
    const row=rows.find(r=>r.taskId===task.id);
    const access=assignmentEligibility({
      published:!!row, coverageValid:!!ids.length, verifiedPracticePoint:!!task.practicePointId,
      blocked:ids.some(id=>progress.blocked?.includes(id)),
      status:row?.latest?.status,knowledgeStatuses:task.knowledge.map(p=>facts.points?.[p.id]),
      browserReview:!!ids.length && ids.every(id=>grant.micro?.some(m=>m.pointId===id) || acquired.has(id)),
      pendingMicro:grant.micro?.some(p=>ids.includes(p.pointId) && p.required && p.completedAt===undefined),
      hardDependencyStatuses:task.prerequisites.map(id=>rows.find(r=>r.taskId===id)?.latest?.status),
    });
    const links=task.outputContract?.references??[];
    const operation=inputOperation(links,facts.inputs?.[task.id]?Object.fromEntries(links.map(l=>[l.input,true])):{});
    return {...access,missingInputs:operation.missing.map(link=>link.input)};
  }
  return {map,progress,practice,taskStates,eligibility};
}
