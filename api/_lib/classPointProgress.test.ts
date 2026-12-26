import {expect,it} from "vitest";
import {originalKnowledgeRequirements} from "./classCourseAccess";
import {createEditorV2,createWorkflowV2} from "../../src/features/workflow/domain/v2/factory";
import {frozenPracticeEdition,releasedRule} from "./classPracticeTerms";
import {classDependencyStatus} from "../../src/features/course/classroom/classPracticeFacts";
import {classPointProgress,type PointDelivery} from "./classPointProgress";

const grant={id:"grant",courseId:"c",classId:"a",courseTitle:"Course",className:"Room",revision:1,publishedAt:"2026-01-01"};
function originalGrant(raw:import("../../src/features/course/classroom/courseMap").ClassCourseMap){
  const course_map={...raw,relations:raw.relations??[]};
  const pins=course_map.chapters.flatMap(ch=>ch.nodes.map((node,index)=>({
    chapter_id:ch.id,position:index+1,node_revision_id:node.revisionId!,
    knowledge_node_revisions:{node_id:node.id},
  })));
  return {...grant,knowledgeRequirements:originalKnowledgeRequirements({course_map,class_course_point_positions:pins})};
}
const task={id:"task",title:"Practice",required:true,practiceOnly:true,completionCriterion:"submitted" as const};
const point={id:"point",title:"Topic",content:"",materials:[],tasks:[task]};
const map={title:"Test",chapters:[{id:"chapter",title:"Chapter",nodes:[point]}]};
const row:PointDelivery={id:"delivery",taskId:"task",publishedAt:"2026-01-01",revision:1,
  latest:{status:"submitted",created_at:"2026-01-02"}};
const project=(rows:PointDelivery[],snapshot:import("../../src/features/course/classroom/courseMap").ClassCourseMap=map)=>classPointProgress("s",grant,snapshot,rows,1,new Set(["point"]));
it("recognizes original classroom terms only for the matching frozen release and edition",()=>{
  const release={id:"release",class_id:grant.classId,course_id:grant.courseId,task_id:task.id,draft_revision:1,
    round_id:"round",title:task.title,courseTitle:map.title,taskKey:task.id,knowledge:[],prerequisites:[],published_at:grant.publishedAt};
  const issued={id:"delivery",release_id:release.id,round_id:release.round_id,started_at:null,class_task_releases:release};
  const old={...map,chapters:[{...map.chapters[0],nodes:[{...point,tasks:[{id:task.id,title:task.title}]}]}]};
  const earlier=frozenPracticeEdition(grant.courseId,1,old);
  const rule=releasedRule(issued,earlier,false);
  expect(rule).toEqual({source:"legacy-class",criterion:"submitted"});
  expect(releasedRule(issued,earlier,true)).toEqual({source:"unknown"});
  expect(releasedRule(issued,undefined,false)).toEqual({source:"unknown"});
  expect(releasedRule(issued,frozenPracticeEdition("other",1,old),false)).toEqual({source:"unknown"});
  expect(releasedRule(issued,frozenPracticeEdition(grant.courseId,2,old),false)).toEqual({source:"unknown"});
  expect(releasedRule({...issued,round_id:"other"},earlier,false)).toEqual({source:"unknown"});
  expect(releasedRule({...issued,class_task_releases:{...release,taskKey:"another"}},earlier,false)).toEqual({source:"unknown"});
  const saved={...release,courseKey:grant.courseId,knowledge:[{id:point.id,title:point.title}]};
  const linked={...issued,class_task_releases:saved};
  const placement={id:task.id,title:task.title,required:true};
  const snapshot={...old,goal:"Earlier",relations:[],chapters:[{...old.chapters[0],nodes:[{...point,tasks:[placement]}]}]};
  const edition=frozenPracticeEdition(grant.courseId,1,snapshot);
  const definition={...createWorkflowV2(),workflowId:"starter",revision:1};
  const original={id:task.id,title:task.title,courseId:grant.courseId,courseTitle:snapshot.title,
    description:"Try",expectedOutput:"Result",requirements:[],acceptanceCriteria:["Complete"],knowledge:saved.knowledge,
    materials:[],prerequisites:[],workflowTemplateId:"starter",starter:{root:{definition,editor:createEditorV2(definition)},children:[]},
    inputSchema:definition.inputSchema,outputSchema:definition.outputSchema,minimumRuns:1,cases:[{id:"case",name:"First",input:{}}],
    guidance:{source:"preset",criteria:[{id:"item",name:"Complete",description:""}]}};
  for(const prompt of [original,{...original,resource:"Tutorial"}]){
    expect(releasedRule(linked,edition,false,prompt)).toEqual(rule);
    expect(releasedRule(linked,edition,true,prompt)).toEqual({source:"unknown"});
  }
  for(const defect of [{mode:null},{completionCriterion:null},{cases:[]},{minimumRuns:2},{courseId:"other"},
    {title:"Updated"},{knowledge:[]},{starter:null},{cases:[...original.cases,...original.cases],minimumRuns:2}]){
    expect(releasedRule(linked,edition,false,{...original,...defect})).toEqual({source:"unknown"});
  }
  expect(releasedRule(linked,edition,false)).toEqual({source:"unknown"});
  for(const node of [{...point,tasks:[placement],revisionId:"new"},{...point,tasks:[placement,{id:task.id,title:task.title}]}]){
    const changed=frozenPracticeEdition(grant.courseId,1,{...snapshot,chapters:[{...snapshot.chapters[0],nodes:[node]}]});
    expect(releasedRule(linked,changed,false,original)).toEqual({source:"unknown"});
  }
  const current=frozenPracticeEdition(grant.courseId,1,map);
  expect(releasedRule({...issued,class_task_releases:{...release,term:"accepted"}},current,true)).toEqual({source:"conflict"});
  const reviewed={...row,completion:rule,latest:{...row.latest!,status:"accepted" as const,reviewed_at:"2026-01-04"}};
  expect(classDependencyStatus({...row,completion:rule},1)).toBe("not_started");
  expect(classDependencyStatus({...reviewed,latest:{...reviewed.latest,reviewed_at:null}},1)).toBe("not_started");
  expect(classDependencyStatus({...reviewed,completion:{source:"unknown"}},1)).toBe("not_started");
  expect(classDependencyStatus(reviewed,1)).toBe("accepted");
  expect(classDependencyStatus(reviewed,2)).toBe("not_started");
});
it("keeps an undelivered requirement opaque and never grants completion from an unrelated knowledge record",()=>{
  const progress=project([]);
  expect(progress.learned).toEqual([]);
  expect(progress.pending).toEqual(["point"]);
  expect(JSON.stringify(progress)).not.toContain("task");
});
it("counts only effective submissions in the applicable round",()=>{
  expect(project([row]).learned).toEqual(["point"]);
  expect(project([row,{...row,id:"new",roundNumber:2,latest:null}]).learned).toEqual([]);
  expect(project([{...row,latest:{...row.latest!,withdrawn_at:"2026-01-03"}}]).learned).toEqual([]);
  expect(project([{...row,latest:{...row.latest!,status:"needs_revision"}}]).learning).toEqual(["point"]);
});
it("leaves optional practice out of the denominator and does not touch original identities",()=>{
  const sample=structuredClone(map);
  sample.chapters[0].nodes[0].tasks[0].required=false;
  expect(project([row],sample)).toMatchObject({learned:[],optional:["point"]});
  sample.chapters[0].nodes[0].tasks[0].practiceOnly=false;
  expect(project([],sample)).toMatchObject({learned:[],optional:["point"]});
  const earlier={...sample,relations:[],chapters:[{...sample.chapters[0],nodes:[{...point,revisionId:"v",tasks:[]}]}]};
  expect(classPointProgress("s",originalGrant(earlier),earlier,[],1,new Set(["point"])))
    .toMatchObject({learned:["point"],optional:[]});
});

it("uses the same denominator for granted class catalog entries",async()=>{
  const {readClassCourseCounts}=await import("./classCourseGraph");
  const db={from(table:string){
    return {select(){return this;},eq(){return this;},in(){
      return {data:table==="class_course_editions"?[{revision:1,course_map:map}]:[],error:null};
    }};
  }};
  const counts=await readClassCourseCounts(db as unknown as Parameters<typeof readClassCourseCounts>[0],"s",
    [{...row,title:"Task",classId:"a",courseId:"c"}],[grant]);
  expect(counts[0]).toMatchObject({knowledgeCount:1,learnedCount:1});
  expect(counts[0].sections).toStrictEqual([{id:"point",title:"Topic",chapter:"Chapter",chapterId:"chapter"}]);
});

it("requires both a configured reading and an effective submission without awarding shared mastery",()=>{
  const snapshot={...map,chapters:[{...map.chapters[0],nodes:[{...point,readingRequired:true,content:"Read"}]}]};
  const result=(readings:Record<string,number>,rows:PointDelivery[])=>classPointProgress("s",{...grant,readings},
    snapshot,rows,1,new Set());
  expect(result({},[row]).learning).toEqual(["point"]);
  expect(result({point:500},[]).pending).toEqual(["point"]);
  expect(result({point:500},[row]).learned).toEqual(["point"]);
  expect(result({other:500},[row]).learned).toEqual([]);
});

it("does not let an added practice replace the original, or an acquired original excuse added work",()=>{
  const snapshot={...map,relations:[],chapters:[{...map.chapters[0],nodes:[{...point,revisionId:"shared-v1",
    tasks:[{...task,practiceOnly:false}]}]}]};
  const result=(known:string[],rows:PointDelivery[])=>classPointProgress("s",originalGrant(snapshot),snapshot,rows,1,new Set(known));
  expect(result(["point"],[])).toMatchObject({learned:[],learning:["point"]});
  expect(result([],[row]).learned).toEqual([]);
  expect(result(["point"],[row]).learned).toEqual(["point"]);
});

it("excludes an untracked private reading from the denominator without hiding an acquired shared point",()=>{
  const sample={...point,tasks:[],content:"Read"};
  const snapshot={...map,chapters:[{...map.chapters[0],nodes:[sample]}]};
  expect(project([],snapshot)).toMatchObject({learned:[],optional:["point"]});
  const reference={...map,chapters:[{...map.chapters[0],nodes:[{...sample,revisionId:"v"}]}]};
  expect(project([],reference)).toMatchObject({learned:[],optional:["point"]});
  const frozen={...reference,relations:[]};
  expect(classPointProgress("s",originalGrant(frozen),frozen,[],1,new Set(["point"])))
    .toMatchObject({learned:["point"],optional:[]});
  const incomplete={...grant,knowledgeRequirements:originalKnowledgeRequirements({
    course_map:frozen,class_course_point_positions:[],
  })};
  expect(classPointProgress("s",incomplete,frozen,[],1,new Set(["point"])))
    .toMatchObject({learned:[],optional:[],waits:{point:"unverified"}});
});

it("isolates equal task IDs across editions and waits for the actual review timestamp",()=>{
  const snapshot={...map,chapters:[{...map.chapters[0],nodes:[{...point,
    tasks:[{...task,completionCriterion:"accepted" as const}]}]}]};
  const accepted={...row,latest:{...row.latest!,status:"accepted" as const}};
  const reviewed={...accepted,latest:{...accepted.latest,reviewed_at:"2026-01-04"}};
  expect(project([row],snapshot)).toMatchObject({learning:["point"],learned:[],awaitingReview:["point"]});
  expect(project([accepted],snapshot).learned).toEqual([]);
  expect(project([reviewed],snapshot).learned).toEqual(["point"]);
  expect(project([{...reviewed,revision:0}],snapshot)).toMatchObject({pending:["point"],learned:[]});
  expect(project([{...reviewed,latest:{...reviewed.latest,withdrawn_at:"2026-01-05"}}],snapshot).learned).toEqual([]);
});

it("uses pinned Learn proofs for the original and scopes optional work to this release",()=>{
  const shared={...point,revisionId:"original",tasks:[{...task,practiceOnly:false}]};
  const snapshot={...map,chapters:[{...map.chapters[0],nodes:[shared]}]};
  const path={pointId:"point",id:"path",revision:1,title:"Learn",started:true,required:true,available:true};
  const progress=(micro:typeof path & {completedAt?:number},rows:PointDelivery[])=>classPointProgress("s",
    {...grant,micro:[micro]},snapshot,rows,1,new Set(["point"]));
  expect(progress(path,[row])).toMatchObject({learned:[],learning:["point"]});
  expect(progress({...path,completedAt:10},[]).learned).toEqual([]);
  expect(progress({...path,completedAt:10},[]).times).toEqual({point:{baseCompletedAt:10}});
  const completed=progress({...path,completedAt:10},[row]);
  expect(completed.learned).toEqual(["point"]);
  expect(completed.times?.point).toEqual({baseCompletedAt:10,completedAt:Date.parse("2026-01-02"),recognizedAt:Date.parse("2026-01-02")});
  const early=classPointProgress("s",{...grant,micro:[{...path,completedAt:10}]},
    {...map,chapters:[{...map.chapters[0],nodes:[{...shared,tasks:[]}]}]},[],1,new Set());
  expect(early.times?.point).toEqual({baseCompletedAt:10,completedAt:10,recognizedAt:Date.parse(grant.publishedAt)});
  expect(progress({...path,completedAt:10},[{...row,latest:null}]).times).toEqual({point:{baseCompletedAt:10}});
  expect(progress({...path,available:false},[row]).learned).toEqual([]);
  expect(progress({...path,required:false},[row]).learned).toEqual(["point"]);
});

it("propagates a missing external prerequisite without clearing the student's global facts",()=>{
  const ids=["a","b","c","d"];
  const acquired=new Set(ids);
  const snapshot={title:"Sample",chapters:[{id:"one",title:"One",nodes:ids.map(id=>({
    id,title:id,revisionId:id+"-v1",tasks:[],materials:[],content:"",
  }))}],relations:[
    {id:"second",source:"b",target:"c",strength:"hard" as const},
    {id:"first",source:"a",target:"b",strength:"hard" as const},
    {id:"optional",source:"b",target:"d",strength:"soft" as const},
  ]};
  const progress=classPointProgress("s",{...originalGrant(snapshot),externalBlocks:["a"]},snapshot,[],1,acquired);
  expect(progress.blocked).toEqual(["a","b","c"]);
  expect(progress.learned).toEqual(["d"]);
  expect([...acquired]).toEqual(ids);
  expect(classPointProgress("s",originalGrant(snapshot),snapshot,[],1,acquired).learned).toEqual(ids);
});

it("shows preserved mastery alongside course-only gaps without giving mastery to independent tasks",async()=>{
  const {classPointLabel}=await import("../../src/features/course/classroom/courseRelease");
  const shared={...point,revisionId:"original",tasks:[{...task,practiceOnly:false}]};
  const scoped={...map,chapters:[{...map.chapters[0],nodes:[shared]}]};
  const prior=new Set(["point"]);
  const label=(delivery:PointDelivery,snapshot:typeof map|typeof scoped=scoped)=>
    classPointLabel(classPointProgress("s",grant,snapshot,[delivery],1,prior,prior),"point");
  expect(label({...row,latest:null},{...scoped,chapters:[{...scoped.chapters[0],nodes:[{...shared,tasks:[task]}]}]})).toBe("基础已掌握 · 本课待补实践");
  expect(label({...row,latest:null})).toBe("基础已掌握 · 本课待补实践");
  expect(label({...row,latest:{...row.latest!,status:"needs_revision"}})).toBe("基础已掌握 · 需修改");
  expect(label(row)).toBe("已掌握");
  expect(label(row,map)).toBe("已完成");
  expect(label({...row,latest:null},map)).toBe("未开始");
  const second={...task,id:"another",completionCriterion:"accepted" as const};
  const together={...map,chapters:[{...map.chapters[0],nodes:[{...point,tasks:[task,second]}]}]};
  for(const delayed of [[],[{...row,id:"second",taskId:second.id}]]){
    const open=project([{...row,latest:null,started:true},...delayed],together);
    expect(open).toMatchObject({nextTaskId:task.id,courseStatus:{state:"open",started:true}});
    expect(classPointLabel(open,"point")).toBe("学习中");
    const waiting=project([row,...delayed],together);
    expect(waiting.courseStatus.state).toBe("waiting");
    expect(classPointLabel(waiting,"point")).toBe(delayed.length?"待评价":"待发放");
  }
});

it("separates an issued course supplement from the shared baseline",()=>{
  const shared={...point,revisionId:"original",tasks:[]};
  const snapshot={...map,chapters:[{...map.chapters[0],nodes:[shared]}]};
  const base={pointId:"point",id:"base",revision:1,title:"Learn",started:true,required:true,available:true};
  const extra={...base,id:"additional",sourceCourseId:grant.courseId};
  const projectBoth=(first?:number,second?:number)=>classPointProgress("s",
    {...grant,micro:[{...base,completedAt:first},{...extra,completedAt:second}]},snapshot,[],1,new Set(["point"]));
  expect(projectBoth(10)).toMatchObject({learned:[],microDue:["point"],times:{point:{baseCompletedAt:10}}});
  expect(projectBoth(10).practiceDue).toBeUndefined();
  expect(projectBoth(undefined,20)).toMatchObject({learned:[]});
  expect(projectBoth(undefined,20).times).toBeUndefined();
  expect(projectBoth(10,20)).toMatchObject({learned:["point"],times:{point:{baseCompletedAt:10,completedAt:20}}});
});

it("requires the private point's own issued course Micro without granting global credit",()=>{
  const path={id:"lesson",pointId:point.id,title:"Sample",revision:1,sourceCourseId:grant.courseId,
    started:false,required:true,available:true};
  const snapshot={...map,courseMicro:[{id:path.id,pointId:path.pointId,revision:1}],
    chapters:[{...map.chapters[0],nodes:[{...point,tasks:[]}]}]};
  const read=(overrides:Partial<typeof path & {completedAt:number}>)=>classPointProgress("s",
    {...grant,micro:[{...path,...overrides}]},snapshot,[],1,new Set(["point"]));
  expect(read({})).toMatchObject({learned:[],optional:[]});
  expect(read({started:true})).toMatchObject({learning:["point"],learned:[]});
  expect(read({available:false})).toMatchObject({learned:[],optional:[]});
  expect(read({required:false})).toMatchObject({learned:[],optional:["point"]});
  expect(read({completedAt:20})).toMatchObject({learned:["point"],times:{point:{completedAt:20}}});
  expect(read({completedAt:20}).times?.point.baseCompletedAt).toBeUndefined();
  expect(read({sourceCourseId:"other",completedAt:20}).learned).toEqual([]);
});

it("counts an accepted practice placement on a shared point without awarding base mastery",()=>{
  const shared={...point,revisionId:"public",tasks:[{...task,completionCriterion:"accepted" as const}]};
  const snapshot={...map,chapters:[{...map.chapters[0],nodes:[shared]}]};
  const progress=(delivery:PointDelivery)=>classPointProgress("s",grant,snapshot,[delivery],1,new Set());
  expect(progress(row).learned).toEqual([]);
  const accepted=progress({...row,latest:{...row.latest!,status:"accepted",reviewed_at:"2026-01-03"}});
  expect(accepted.learned).toEqual(["point"]);
  expect(accepted.baseMastered ?? []).toEqual([]);
});
