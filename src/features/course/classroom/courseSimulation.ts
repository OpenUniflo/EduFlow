import {classDependencyStatus,positionRule,practicePositions} from "./classPracticeFacts";
import {assignmentEligibility} from "@/shared/learning/assignmentEligibility";
import {receiptReview} from "@/shared/learning/practiceLifecycle";
import {reviewText} from "@/shared/learning/reviewDecision";
import type {KnowledgeGraph} from "@/features/knowledge/types";
import {activePointScope,issuedPracticeRules,issuedEligibility,reviewOnlyTargets} from "./issuedPractice";
import {compatiblePorts} from "../learningPoints/dependencies";
import {compileOutputBindings,fieldSchema,practiceOperations} from "../learningPoints/outputContract";
import type {CourseRuntimeData} from "../runtime/courseRuntime";
import {practiceSettings} from "./practiceSettings";
import {classPointProgress} from "./classPointProgress";
import {issuedCourseMap} from "./issuedCourseMap";
import {studentPractice} from "./studentPractice";
import type {ClassCourseMap} from "./courseMap";
import type {CourseAccess,IssuedMicro} from "./courseRelease";
import type {PracticeSubmissionStatus,PracticeTask,StudentDelivery} from "./model";

export const inputExamples={missing:"未选择",valid:"已选可用版本",provided:"已按要求自行提供",expired:"版本过期",revoked:"已撤销",wrongType:"类型不符"};
export type SimulationPath=Omit<IssuedMicro,"started"|"completedAt"> & {steps?:readonly string[]};
export type SimulationScope=Pick<CourseAccess,"externalBlocks"|"knowledgeRequirements"> & {
  graph?:KnowledgeGraph;
  reviewable?:readonly string[];
  completion?:Record<string,StudentDelivery["completion"]>;
  incomplete?:readonly string[];
  platform?:boolean;
  unknownMicro?:readonly string[];
  legacyReview?:{policy:"enabled"|"point"|"none";required:string[]};
};
export type SimulationFacts={
  external?:Record<string,boolean>;
  tasks?:Record<string,"pending"|"ready"|"started"|PracticeSubmissionStatus>;
  points?:Record<string,"learned"|"mastered"|undefined>;
  readings?:Record<string,boolean>;
  steps?:Record<string,readonly string[]>;
  inputs?:Record<string,Record<string,keyof typeof inputExamples>>;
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
export function simulateCourse(snapshot:ClassCourseMap,available:PracticeTask[],courseId:string,revision:number,
  paths:SimulationPath[],facts:SimulationFacts,scope?:SimulationScope) {
  const publishedAt=new Date(0).toISOString();
  const canReview=(task:PracticeTask)=>scope?.reviewable?.includes(task.id)===true &&
    receiptReview({scope:"class",current:true,status:"submitted",hasQuestion:reviewText(task.title),
      criteria:task.acceptanceCriteria,resultAvailable:true}).canGrade;
  const externalBlocks=scope?.externalBlocks?.filter(id=>!facts.external?.[id]);
  const grant:CourseAccess={externalBlocks,knowledgeRequirements:scope?.knowledgeRequirements,id:"preview",classId:"preview",className:"只读预览",revision,publishedAt,courseId,courseTitle:snapshot.title,
    readings:Object.fromEntries(Object.entries(facts.readings??{}).filter(([,done])=>done).map(([key])=>[key,1])),
    micro:paths.map(({steps,...p})=>{
      const selected=new Set(facts.steps?.[p.id]);
      const done=p.available && steps?.length && steps.every(id=>selected.has(id));
      return {...p,started:!!(p.available && steps?.some(id=>selected.has(id))),completedAt:done?1:undefined};
    })};
  const positions=practicePositions(snapshot);
  const rows:StudentDelivery[]=available.flatMap(task=>{
    const setting=facts.tasks?.[task.id];
    const status=(setting==="accepted" || setting==="needs_revision") && !canReview(task)?"submitted":setting;
    if(status==="pending")return [];
    const completion=scope?.completion?.[task.id]??positionRule(positions.get(task.id),task.completionCriterion);
    return [{...grant,id:task.id,taskId:task.id,title:task.title,completion,started:!!status && status!=="ready",
      latest:!status || status==="ready" || status==="started"?null:{id:task.id,created_at:publishedAt,status,
        reviewed_at:status==="accepted"?publishedAt:null,feedback:null,
        metrics:{cases:0,runs:0,missingReceipts:0,tokens:null,calls:0,medianMs:0}}}];
  });
  const mastered=new Set(Object.keys(facts.points??{}).filter(id=>facts.points?.[id]==="mastered"));
  const acquired=new Set(Object.keys(facts.points??{}).filter(id=>facts.points?.[id]));
  const active=scope?.graph && activePointScope(scope.graph);
  const progress=classPointProgress("preview",grant,snapshot,rows,revision,acquired,mastered,active,scope);
  const map=issuedCourseMap(snapshot,rows,revision,revision);
  const practice=studentPractice(map,grant,rows,revision,revision);
  const taskStates=new Map(practice.steps.map(t=>[t.taskId,t.stateLabel??"待完成"]));
  const check=issuedPracticeRules(snapshot,grant,acquired,active,scope);
  const blocked=new Set(progress.blocked);
  const assigned=new Set(rows.map(r=>r.taskId));
  const ports=compileOutputBindings(available.filter(task=>assigned.has(task.id)));
  const outputs=new Map(ports.outputs.map(p=>[p.id,p]));
  const validInputs=new Set(ports.bindings.flatMap(binding=>{
    const input=ports.inputs.find(port=>port.id===binding.input);
    const compatible=input && [binding.output,...binding.alternatives??[]].some(id=>{
      const output=outputs.get(id);
      return output && compatiblePorts(input,output);
    });
    return compatible?[binding.input]:[];
  }));
  function eligibility(task:PracticeTask) {
    const ids=task.practicePointId?[task.practicePointId]:task.knowledge.map(p=>p.id);
    const row=rows.find(r=>r.taskId===task.id);
    const request={
      published:!!row,status:row?.latest?.status??(row?.started?"started":undefined),
      hardDependencyStatuses:task.prerequisites.map(id=>classDependencyStatus(rows.find(r=>r.taskId===id),revision)),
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
    const selected=Object.fromEntries(links.filter(link=>states?.[link.input]==="provided" ?
      link.allowSelf && link.input!=="workflow" && fieldSchema(task,"input",link.input) :
      states?.[link.input]==="valid" && validInputs.has(JSON.stringify([task.id,link.input])))
      .map(link=>[link.input,true]));
    const operation=practiceOperations(access,links,task.submissionMode,selected);
    return {...access,canReview:canReview(task),canRun:operation.canRun,canPrepareSubmit:operation.canPrepareSubmit,canSubmit:operation.canSubmit,
      missingInputs:operation.run.missing.map(link=>link.input),
      missingSubmissionInputs:operation.receipt.missing.map(link=>link.input),
      inputReasons:operation.run.missing.map(link=>{
        const state=states?.[link.input]??"missing";
        return link.input+" · "+(state==="valid"||state==="provided"?"来源或字段不可用":inputExamples[state]);
      })};

  }
  return {map,progress,practice,taskStates,eligibility,canReview};
}
