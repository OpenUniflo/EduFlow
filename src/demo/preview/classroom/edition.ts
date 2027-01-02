import {sampleExercises,chartExercises} from "./exercises";
import {pathIssue} from "@/features/course/authoring/exerciseDraft";
import { emptyCourseAuthoringDraft, createEditableKnowledgeGraph } from "@/features/course/authoring/courseAuthoringDraft";
import type { PersistedCourseAuthoringDraft } from "@/features/course/authoring/CourseAuthoringDraftRepository";
import { editionRelations } from "@/features/course/authoring/editionDraft";
import { referenceBody } from "@/features/course/learningPoints/reference";
import { courseMap, teachingOrder } from "@/features/course/classroom/courseMap";
import { draftTask } from "@/features/course/classroom/courseSimulation";
import { chapterScope } from "@/features/course/classroom/chapterScope";
import { practicePositions, positionRule } from "@/features/course/classroom/classPracticeFacts";
import { issuedCourseMap } from "@/features/course/classroom/issuedCourseMap";
import { withPrivatePlacements, type PrivateAnswer } from "@/features/course/classroom/practicePreviewContext";
import { releaseIssues, releaseContent, type CourseAccess } from "@/features/course/classroom/courseRelease";
import {practiceMetrics,type PracticeClass,type PracticeStudent,type StudentDelivery} from "@/features/course/classroom/model";
import type { OutputSnapshot } from "@/features/course/learningPoints/outputSnapshot";
import type { ClassSubmission } from "@/features/course/classroom/SubmittedWorkflow";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import type { MilestoneLink } from "@/features/course/classroom/courseSurface";
import { reviewDecision } from "@/shared/learning/reviewDecision";
import { templates } from "./workflow";
import { classroom, sampleClassCourse, sampleGraph, samplePlan } from "./catalog";

export type Plan = {marked:string[]; links:readonly MilestoneLink[]; required:Record<string,boolean>};
export type Book = {source:CourseRuntimeData;draft:PersistedCourseAuthoringDraft|null;plan:Plan};
export type Delivery = StudentDelivery & {student:PracticeStudent;roundId:string;releaseId:string;roundNumber:number};
export type Entry = ClassSubmission["submission"] & {requestId:string;requestKey?:string;inputs?:ClassSubmission["inputs"]};
export type Edition = ReturnType<typeof issue>;
export type Output = {id:string;task_id:string;delivery_id:string;output_id:string;version:number;digest:string;created_at:string;
  body:OutputSnapshot;inputs:Record<string,string>;requestId:string;revoked?:boolean};

export type Workspace = {
  books:Book[]; classes:PracticeClass[]; editions:Edition[]; submissions:Entry[];
  answers:Record<string,PrivateAnswer>; outputs:Output[]; steps:string[];
};

export function project(book:Book) {
  const runtime=book.draft?.previewRuntime ?? book.source;
  const state=book.draft?.state ?? emptyCourseAuthoringDraft(runtime.course.id);
  const graph=createEditableKnowledgeGraph(sampleGraph,state);
  const refs=Object.entries(state.pointReferences??{});
  const labels=new Map<string,{title:string;description:string}>(graph.nodes.map(node=>[node.id,node]));
  for(const [id,ref] of refs) labels.set(id,{title:ref.title,description:referenceBody(ref)});
  const notes={...state.learningNotes,...Object.fromEntries(refs.map(([id,ref])=>[id,referenceBody(ref)]))};
  const edges=editionRelations(runtime.editionMap,state,graph.edges.filter(e=>e.relation==="prerequisite"));
  const full=courseMap(runtime,labels,notes,state.knowledgeOrder,edges,state.materialVersions,state.practiceLinks);
  full.teaching=teachingOrder(runtime);
  for(const point of full.chapters.flatMap(c=>c.nodes)){
    point.revisionId=state.pointReferences?.[point.id]?.revisionId ?? graph.nodes.find(n=>n.id===point.id)?.currentRevisionId;
    if(state.requiredReadings?.includes(point.id)){
      point.readingRequired=true;
      point.minimumReadingSeconds=state.readingSeconds?.[point.id]??5;
    }
  }
  const {map}=chapterScope(full,state.openChapterIds);
  const positions=practicePositions(map);
  const tasks=runtime.assignments.flatMap(a=>{
    const task=positions.has(a.id) && draftTask(runtime,map,a.id);
    if(!task)return [];
    const template=task.mode==="workflow" && templates.find(t=>t.workflowId===task.workflowTemplateId);
    if(template && template.editor){
      const {definition,editor}=template;
      task.starter={root:{definition,editor,structuralValidity:true},children:[]};
      task.inputSchema=definition.inputSchema;
      task.outputSchema=definition.outputSchema;
    }
    // draftTask also spreads assignment-only fields. Keep the compiled
    // settings once so the authoring copy cannot expose teacher case answers.
    const {classPractice:_,...issued}=task as typeof task & {classPractice?:unknown};
    return [issued];
  });
  const revision=book.draft?.revision??0;
  const openPoints=new Set(map.chapters.flatMap(c=>c.nodes.map(n=>n.id)));
  const paths=(state.microPaths??[]).filter(p=>p.mode==="learn"&&p.status!=="archived"&&openPoints.has(p.knowledgeId));
  const issues=releaseIssues(map,tasks);
  for(const path of paths){
    const problem=pathIssue(path);
    if(problem)issues.push("「"+path.title+"」"+problem.message);
  }
  return {graph,map,tasks,revision,paths, ...releaseContent(map,new Set(paths.map(p=>p.knowledgeId))),issues,
    digest:"sample-"+revision,excluded:[],openChapters:map.chapters.map(c=>c.title)};
}

export function names(book:Book) {
  return new Map((book.draft?.previewRuntime??book.source).assignments.filter(a=>book.plan.marked.includes(a.id))
    .map(a=>[a.id,a.outputContract?.outputs[0]?.name??a.title]));
}

export function issue(book:Book,group:PracticeClass,choices:Record<string,boolean>,prior:{grant:CourseAccess;rows:Delivery[]}[],
  requestId:string,mode:string,publishedAt=new Date().toISOString()) {
  const courseId=book.source.course.id;
  const projection=project(book);
  const previous=prior.filter(e=>e.grant.classId===group.id && e.grant.courseId===courseId);
  const revision=Math.max(projection.revision,1,...prior.filter(e=>e.grant.courseId===courseId).map(e=>e.grant.revision+1));
  const grant:CourseAccess={id:"access-"+crypto.randomUUID(),courseId,courseTitle:projection.map.title,
    classId:group.id,className:group.name,revision,publishedAt,readings:{}};
  const paths=projection.paths.map(path=>({...path,revision,status:"published" as const,classEdition:true}));
  grant.micro=paths.map(p=>({id:p.id,revision,pointId:p.knowledgeId,title:p.title,required:p.required,
    sourceCourseId:p.courseId,started:false,available:true}));
  const tasks=projection.tasks.filter(t=>Object.prototype.hasOwnProperty.call(choices,t.id));
  const visible=new Set(tasks.map(t=>t.id));
  const privateIds=new Set(tasks.filter(t=>!choices[t.id]).map(t=>t.id));
  const positions=practicePositions(projection.map);
  const rows:Delivery[]=tasks.filter(t=>!privateIds.has(t.id)).map(t=>{
    const last=previous.flatMap(e=>e.rows).find(row=>row.taskId===t.id);
    const update=last && mode==="update";
    return {...grant,student:classroom.students[0],id:crypto.randomUUID(),taskId:t.id,title:t.title,releaseId:crypto.randomUUID(),
      roundId:update?last.roundId:crypto.randomUUID(),roundNumber:update?last.roundNumber:(last?.roundNumber??0)+1,
      assessed:true,mode:t.mode,completion:positionRule(positions.get(t.id),t.completionCriterion),started:false,latest:null};
  });
  const map=withPrivatePlacements(issuedCourseMap(projection.map,rows,revision,revision),projection.map,privateIds);
  const peerRows=group.students.filter(s=>s.id!==classroom.students[0].id).flatMap(student=>
    rows.map(row=>({...row,student,id:crypto.randomUUID()})));
  return structuredClone({grant,map,paths,graph:projection.graph,rows,tasks,peerRows,requestId,
    privateIds:[...privateIds],marks:[...names(book)].filter(([id])=>visible.has(id)),
    links:book.plan.links.filter(e=>visible.has(e.source)&&visible.has(e.target))});
}

// Earlier releases use the same scope, round and snapshot rules as a teacher publication.
function sampleHistory(book:Book) {
  const editions:Edition[]=[];
  const submissions:Entry[]=[];
  for (const [revision,days] of [[1,17],[2,10]] as const) {
    const snapshot=structuredClone(book);
    const draft=snapshot.draft!;
    draft.revision=revision;
    draft.state.openChapterIds=sampleClassCourse.chapters.slice(0,revision).map(ch=>ch.id);
    const runtime=draft.previewRuntime!;
    const compare=runtime.assignments.find(t=>t.id==="compare")!;
    compare.description=revision===1
      ? "对照两组原始问卷，记录各组有效问卷数和步行人数。"
      : "计算两组步行人数占有效问卷数的比例，说明两组能否直接按人数比较。";
    const at=(hours:number)=>new Date(Date.now()-(days*24-hours)*3600000).toISOString();
    // A follow-up and its source are always issued in the same round.
    const choices:Record<string,boolean>={compare:true,journal:true};
    if (revision===2) {
      choices.check=true;
      choices.audit=true;
      runtime.assignments.find(t=>t.id==="check")!.title="检查两组出行问卷的完整性并说明缺失数据的处理方法";
    }
    const edition=issue(snapshot,classroom,choices,editions,crypto.randomUUID(),"new-round",at(0));
    editions.unshift(edition);
    const row=edition.rows.find(r=>r.taskId===compare.id)!;
    row.started=true;
    const criteria=compare.acceptanceCriteria.map(rubric=>({rubric}));
    const review=(hour:number,text:string,feedback:string,complete:boolean)=>{
      const decision=reviewDecision(criteria,criteria.map(({rubric},index)=>({index,rubric,
        passed:complete || index===0,evidence:index===0 ? "已列出两组人数。" : feedback})))!;
      submissions.unshift({id:crypto.randomUUID(),delivery_id:row.id,requestId:crypto.randomUUID(),
        created_at:at(hour),reviewed_at:at(hour+1),feedback,criterionReview:decision.judgments,
        status:decision.status,response:{kind:"answer",text},runs:[],metrics:practiceMetrics([])});
    };
    if (revision===1) {
      review(1,"第一组 24 份，第二组 18 份。","请补充各组的步行人数。",false);
      review(3,"第一组 24 份，12 人步行。第二组 18 份，9 人步行。","人数记录完整，与原始问卷一致。",true);
    } else {
      review(1,"第一组 12 人步行，第二组 9 人步行，第一组更多。","请用有效问卷数作分母，补充两组的步行占比。",false);
      edition.rows.find(r=>r.taskId==="check")!.started=true;
    }
  }
  return {editions,submissions};
}

// Older sample sessions also need the revision used when the course was
// authored. Keep the base positions, existing edits and issued editions intact.
export function prepareSampleDraft({source,draft}:Book) {
  if(!draft || source.course.id!==sampleClassCourse.course.id)return;
  const state=draft.state;
  const refs=state.pointReferences??={};
  for(const {nodeId} of source.curriculumCoverages){
    if(refs[nodeId] || state.learningNotes?.[nodeId]!==undefined ||
      !draft.previewRuntime.curriculumCoverages.some(p=>p.nodeId===nodeId))continue;
    const original=sampleGraph.revisions.find(r=>r.nodeId===nodeId && r.version===1);
    if(original)refs[nodeId]={title:original.title,description:original.description,revisionId:original.id,supplement:""};
  }
}

export function newWorkspace():Workspace {
  const state=emptyCourseAuthoringDraft(sampleClassCourse.course.id);
  state.requiredReadings=["table","proportion"];
  state.readingSeconds={table:5,proportion:5};
  const book:Book={source:sampleClassCourse,plan:structuredClone(samplePlan),
    draft:{revision:3,updatedAt:new Date().toISOString(),previewRuntime:sampleClassCourse,state}};
  prepareSampleDraft(book);
  const choices=Object.fromEntries(sampleClassCourse.assignments.map(t=>[t.id,book.plan.required[t.id]??true]));
  const history=sampleHistory(book);
  state.microPathsEdited=true;
  state.microPaths=[sampleExercises(sampleClassCourse.course.id),chartExercises(sampleClassCourse.course.id)];
  const edition=issue(book,classroom,choices,history.editions,crypto.randomUUID(),"new-round");
  const peer=edition.peerRows.find(r=>r.taskId==="compare")!;
  peer.started=true;
  const submissions:Entry[]=["两组的步行人数分别为 12 人和 9 人，占比均为一半。","第一组步行的人更多。"].map((text,i)=>({
    id:crypto.randomUUID(),delivery_id:peer.id,requestId:crypto.randomUUID(),created_at:new Date(Date.now()-i*60000).toISOString(),
    status:i?"needs_revision":"submitted",feedback:i?"请结合有效问卷总数比较占比。":null,
    reviewed_at:i?new Date(Date.now()-30000).toISOString():null,response:{kind:"answer",text},runs:[],metrics:practiceMetrics([]),
  }));
  return {books:[book],classes:[structuredClone(classroom),{...structuredClone(classroom),name:"示例二班",id:"00000000-0000-4000-8000-000000000011"}],
    editions:[edition,...history.editions],submissions:[...submissions,...history.submissions],answers:{},outputs:[],steps:[]};
}
