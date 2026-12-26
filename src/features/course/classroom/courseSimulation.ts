import {positionRule,practicePositions} from "./classPracticeFacts";
import {assignmentEligibility} from "@/shared/learning/assignmentEligibility";
import {receiptReview} from "@/shared/learning/practiceLifecycle";
import {reviewText} from "@/shared/learning/reviewDecision";
import {simulationDate,type SimulationTimeline} from "./simulationTimeline";
import type {KnowledgeGraph} from "@/features/knowledge/types";
import {activePointScope,issuedPracticeRules,issuedEligibility,reviewOnlyTargets} from "./issuedPractice";
import {practiceOperations} from "../learningPoints/outputContract";
import {previewSources,inspectExample,type InputAssumptions} from "./simulationInputs";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import {practiceSettings} from "./practiceSettings";
import {classPointProgress,prerequisiteStatuses} from "./classPointProgress";
import {originalEvidence,type PreviewTask,type TeachingIssues,type OriginalAssumptions} from "./simulationIssues";
import {issuedCourseMap} from "./issuedCourseMap";
import {studentPractice} from "./studentPractice";
import type {ClassCourseMap} from "./courseMap";
import type {CourseAccess,IssuedMicro} from "./courseRelease";
import type {PracticeSubmissionStatus,PracticeTask,StudentDelivery} from "./model";

export {inputExamples} from "./simulationInputs";
export type SimulationPath=Omit<IssuedMicro,"started"|"completedAt"> & {steps?:readonly string[]};
export type SimulationScope=Pick<CourseAccess,"externalBlocks"|"knowledgeRequirements"> & {
  graph?:KnowledgeGraph;
  issues?:TeachingIssues;
  reviewable?:readonly string[];
  completion?:Record<string,StudentDelivery["completion"]>;
  incomplete?:readonly string[];
  platform?:boolean;
  revision?:number|string;
  unknownMicro?:readonly string[];
  legacyReview?:{policy:"enabled"|"point"|"none";required:string[]};
};
export type SimulationFacts={
  timeline?:SimulationTimeline;
  external?:Record<string,boolean>;
  tasks?:Record<string,"pending"|"ready"|"started"|PracticeSubmissionStatus>;
  points?:Record<string,"learned"|"mastered"|undefined>;
  readings?:Record<string,boolean>;
  steps?:Record<string,readonly string[]>;
  inputs?:InputAssumptions;
  originals?:OriginalAssumptions;
};

export function draftTask(runtime:CourseRuntimeData,map:ClassCourseMap,id:string):PracticeTask|undefined {
  const a=runtime.assignments.find(t=>t.id===id);
  if(!a)return;
  const compiled=practiceSettings(a);
  if(!compiled.valid)return;
  const {settings}=compiled;
  const covered=map.chapters.flatMap(c=>c.nodes).filter(n=>n.tasks.some(t=>t.id===id));
  return {...a,...settings,courseTitle:map.title,workflowTemplateId:a.workflowTemplateId??"",
    practicePointId:a.pointPlacement?.nodeId,
    knowledge:a.pointPlacement?[]:[...new Map(covered.map(n=>[n.id,{id:n.id,title:n.title}])).values()],
    prerequisites:runtime.assignmentDependencies.filter(d=>d.targetAssignmentId===id && d.strength==="hard").map(d=>d.sourceAssignmentId),
    materials:[...new Map(covered.flatMap(n=>n.materials.map(m=>[m.id,m] as const))).values()]};
}

// The only synthetic facts are supplied here. No actor, clock, receipt,
// learner repository, workflow runner or write client from the real account.
export function simulateCourse(snapshot:ClassCourseMap,available:PreviewTask[],courseId:string,revision:number,
  paths:SimulationPath[],facts:SimulationFacts,scope?:SimulationScope) {
  const publishedAt=simulationDate(facts.timeline?.issued);
  const finishedPaths=new Set<string>();
  const canReview=(task:PracticeTask)=>scope?.reviewable?.includes(task.id)===true &&
    receiptReview({scope:"class",current:true,status:"submitted",hasQuestion:reviewText(task.title),
      criteria:task.acceptanceCriteria,resultAvailable:true}).canGrade;
  const externalBlocks=scope?.externalBlocks?.filter(id=>!facts.external?.[id]);
  const grant:CourseAccess={externalBlocks,knowledgeRequirements:scope?.knowledgeRequirements,id:"preview",classId:"preview",className:"只读预览",revision,publishedAt,courseId,courseTitle:snapshot.title,
    readings:Object.fromEntries(Object.entries(facts.timeline?.readings??{}).flatMap(([key,time])=>
      facts.readings?.[key] && time!==undefined?[[key,time] as const]:[])),
    micro:paths.map(({steps,...p})=>{
      const selected=new Set(facts.steps?.[p.id]);
      const done=p.available && steps?.length && steps.every(id=>selected.has(id));
      if(done)finishedPaths.add(p.id);
      return {...p,started:!!(p.available && steps?.some(id=>selected.has(id))),completedAt:done?facts.timeline?.paths?.[p.id]:undefined};
    })};
  const positions=practicePositions(snapshot);
  const rows:(StudentDelivery & {releaseId?:string})[]=available.flatMap(task=>{
    const setting=facts.tasks?.[task.id];
    const status=(setting==="accepted" || setting==="needs_revision") && !canReview(task)?"submitted":setting;
    if(status==="pending")return [];
    const completion=scope?.completion?.[task.id]??positionRule(positions.get(task.id),task.completionCriterion);
    return [{...grant,id:task.id,taskId:task.id,releaseId:task.releaseId,title:task.title,completion,started:!!status && status!=="ready",
      latest:!status || status==="ready" || status==="started"?null:{id:task.id,created_at:simulationDate(facts.timeline?.submitted?.[task.id]),status,
        reviewed_at:status==="accepted"?simulationDate(facts.timeline?.reviewed?.[task.id])||null:null,feedback:null,
        metrics:{cases:0,runs:0,missingReceipts:0,tokens:null,calls:0,medianMs:0}}}];
  });
  const mastered=new Set(Object.keys(facts.points??{}).filter(id=>facts.points?.[id]==="mastered"));
  const acquired=new Set(Object.keys(facts.points??{}).filter(id=>facts.points?.[id]));
  const active=scope?.graph && activePointScope(scope.graph);
  const evidence=originalEvidence(rows,available,scope?.issues?.prerequisites,facts.originals);
  const prerequisites=new Map(available.map(task=>[task.id,task.prerequisites]));
  const projection={...scope,finishedPaths,finishedReadings:facts.readings,evidence,prerequisites};
  const progress=classPointProgress("preview",grant,snapshot,rows,revision,acquired,mastered,active,projection);
  const map=issuedCourseMap(snapshot,rows,revision,revision);
  const source=scope?.platform?"platform":"class";
  const practice=studentPractice(map,grant,rows,revision,revision,source);
  const taskStates=new Map(practice.steps.map(t=>[t.taskId,t.stateLabel??"待完成"]));
  const check=issuedPracticeRules(snapshot,grant,acquired,active,projection);
  const blocked=new Set(progress.blocked);
  const assigned=new Set(rows.map(r=>r.taskId));
  const originals=available.filter(task=>task.courseId===courseId && assigned.has(task.id));
  function eligibility(task:PreviewTask) {
    const ids=task.practicePointId?[task.practicePointId]:task.knowledge.map(p=>p.id);
    const row=rows.find(r=>r.taskId===task.id);
    const request={
      published:!!row,status:row?.latest?.status??(row?.started?"started":undefined),
      hardDependencyStatuses:prerequisiteStatuses(evidence,row,task.prerequisites,revision,source),
    };
    const valid=task.practicePointId?!task.knowledge.length:ids.length>0;
    const legacy=scope?.legacyReview;
    const unresolved=snapshot.relations?.some(edge=>!edge.strength && ids.includes(edge.target));
    const normal=valid && !unresolved && !legacy;
    const access=normal?issuedEligibility(check(ids,blocked,task.practicePointId?task.id:undefined),request):
      assignmentEligibility({...request,coverageValid:valid && !!legacy,
        positionIssue:!valid || (unresolved && !legacy) ? ids.length?"damaged":"missing":undefined,
        knowledgeStatuses:task.knowledge.map(n=>facts.points?.[n.id]),
        browserReview:legacy?.policy==="enabled" || (legacy?.policy==="point" && task.knowledge.length>0 && !unresolved && !!scope?.graph &&
          reviewOnlyTargets(ids,scope.graph,acquired,new Set(legacy.required)))});

    const links=task.outputContract?.references??[];
    const states=facts.inputs?.[task.id];
    // The selected simulation state cannot make an unissued or incompatible
    // source available. Never treat these examples as real learner bindings.
    const inputChecks=links.map(link=>{
      const sources=scope?.issues
        ? row?.releaseId && row.releaseId===task.releaseId ? scope.issues.inputs[row.releaseId]?.[link.input]??[] : []
        : previewSources(task,link,originals,scope?.revision??revision);
      return {link,sources,reason:inspectExample(task,link,sources,states?.[link.input])};
    });
    const selected=Object.fromEntries(inputChecks.filter(row=>!row.reason).map(row=>[row.link.input,true]));
    const operation=practiceOperations(access,links,task.submissionMode,selected);
    const answerInputs=task.mode==="instruction"?inputChecks.flatMap(({link,reason})=>{
      const example=states?.[link.input];
      return !reason && typeof example==="object" && example.value?[example.value]:[];
    }):[];
    return {...access,inputChecks,answerInputs,started:!!row?.started,status:row?.latest?.status,platform:scope?.platform,
      canReview:canReview(task),canRun:operation.canRun,canPrepareSubmit:operation.canPrepareSubmit,canSubmit:operation.canSubmit,
      missingInputs:operation.run.missing.map(link=>link.input),
      missingSubmissionInputs:operation.receipt.missing.map(link=>link.input),
      inputReasons:inputChecks.filter(item=>operation.run.missing.includes(item.link))
        .map(item=>item.link.input+" · "+item.reason)};

  }
  return {map,progress,practice,taskStates,eligibility,canReview};
}
