import { emptyCourse, sampleGraph, sampleGovernance, sampleMicro, samplePublicCourse, classroom } from "@/demo/preview/classroom/catalog";
import { templates } from "@/demo/preview/classroom/workflow";
import { project } from "@/demo/preview/classroom/edition";
import type { PracticeClass } from "@/features/course/classroom/model";
import type { CourseAuthoringDraftRead, PersistedCourseAuthoringDraft } from "@/features/course/authoring/CourseAuthoringDraftRepository";
import type { TeachingEdition, TeachingPlan } from "@/features/course/classroom/simulationActivities";
import { isMicroReviewSubmissionCorrect, type MicroLearningSubmission } from "@/features/learning/micro/microLearning";
import { Classroom, SampleError, need, now } from "./classroom";
import { deliveryActions, practiceConflict } from "@/shared/learning/practiceLifecycle";
import {checkInputs,type HandIn} from "./submissions";
import {readOutputSnapshot,selfInputSnapshot} from "@/features/course/learningPoints/outputSnapshot";
import {selfPort} from "@/features/course/learningPoints/outputContract";
import {inputDigest} from "@/features/course/learningPoints/runBinding";
import { records, receipts } from "./records";

type Body = HandIn & PersistedCourseAuthoringDraft & PracticeClass & Parameters<Classroom["publish"]>[0] & {
  expectedRevision:number;title:string;targetOutcome:string;action:string;accessId:string;pointId:string;
  feedback:string;judgments:unknown;input:string;outputId:string;body:unknown;sources?:Record<string,string>;
  snapshot:string;stepId:string;submission?:MicroLearningSubmission;
};

export function respond(room:Classroom,url:URL,method:string,b:Body,navigation:(course:string)=>unknown){
  const {pathname:path,searchParams:q}=url;
  const {data,teacher,student,actor}=room;
  const target=q.get("id")??"", a=q.get("action"),resource=q.get("resource");
  const course=q.get("courseId")??q.get("course")??b.course??samplePublicCourse.course.id;
  const get=method==="GET";
  if(!get)room.authorize(!!actor);
  if(path==="/api/knowledge" && get)return {graph:sampleGraph,governance:sampleGovernance,profile:actor?.profile??null,
    features:{browserModelSyncEnabled:false,embeddingEnabled:false,workflowFileMode:"local"}};
  if(path==="/api/courses"){
    if(get){
      const courses=[...room.courses,...(teacher?data.books.map(c=>c.source):[])];
      return target?{course:need(courses.find(c=>c.course.id===target))}:{courses};
    }
    if(method==="POST"){
      room.authorize(teacher);
      const courseId=crypto.randomUUID();
      data.books.unshift({source:emptyCourse(courseId,b.title,b.targetOutcome),draft:null,plan:{marked:[],links:[],required:{}}});
      return {courseId};
    }
  }
  if(path==="/api/micro"){
    if(!get)room.authorize(student);
    const unit=sampleMicro.units[0],step=unit.steps.find(s=>s.id===b.stepId);
    const correct=step && isMicroReviewSubmissionCorrect(step.interaction,b.submission);
    const steps=student?data.steps:[];
    if(!get && student && b.action==="complete-step" && correct && !steps.includes(b.stepId))steps.push(b.stepId);
    const current=unit.steps.find(s=>!steps.includes(s.id));
    const progress={pathId:sampleMicro.id,status:current?"in_progress":"completed",currentUnitId:unit.id,
      currentStepId:current?.id,startedAt:now(),updatedAt:now()};
    return get?{paths:[sampleMicro],pathProgress:steps.length?[progress]:[],unitProgress:steps.length?[{...progress,
      unitId:unit.id,completedStepIds:steps}]:[]}:{pathProgress:progress,progress,correct,completed:!current};
  }
  if(path==="/api/navigation" && get)return navigation(course);
  room.authorize(!!actor);
  if(path==="/api/progress" && get)return {userKnowledge:[],courseStates:room.courses.filter(r=>r.course.lifecycle==="published").map(r=>({userId:actor?.userId,courseId:r.course.id,
    isActive:student,assignmentStates:{},materialStates:{},updatedAt:now()}))};
  if(path==="/api/course-authoring"){
    room.authorize(teacher);
    const book=room.book(course);
    const authority={actor:need(actor).userId,courseId:course,courseRevision:book.source.revision,
      draftRevision:book.draft?.revision??0,canEdit:true,canPublish:true};
    if(get)return q.get("view")==="access"?authority:{authority,draft:book.draft,baseMicroPaths:[]} satisfies CourseAuthoringDraftRead;
    if(method==="PUT"){
      if(b.expectedRevision!==authority.draftRevision || b.previewRuntime.course.id!==course || b.state.courseId!==course)
        throw new SampleError("草稿已更新，请重试。");
      const result={revision:b.expectedRevision+1,updatedAt:now()};
      book.draft={...result,state:b.state,previewRuntime:b.previewRuntime};
      return result;
    }
  }
  if(path==="/api/workflows" && get && resource==="templates"){
    const purpose=q.get("purpose");
    const list=templates.filter(t=>!purpose || t.purpose===purpose);
    return target?need(list.find(t=>t.workflowId===target)):{items:list.map(({workflowId,name,description,purpose})=>({workflowId,name,description,purpose}))};
  }
  if(path==="/api/workflows" && get)return {items:[],drafts:[],records:[],total:0};
  if(path==="/api/learning" && get)return {items:[],submissions:[]};
  if(path!=="/api/learner")return;
  if(resource==="records" && get)return records(room,q);
  if(resource==="practice-submissions" && get)return {items:[]};
  if(resource!=="classwork")return;
  if(get){
    switch(a){
      case "mine":return room.mine();
      case "counts":return {pending:teacher?room.groups().reduce((v,g)=>v+g.pending,0):0,assigned:student?room.rows.length:0,todo:0};
      case "course-directory":return {items:[]};
      case "platform-connections":return {connections:[],versions:[]};
      case "my-receipts":return {receipts:receipts(room)};
      case "map-points":return {points:student?data.editions.flatMap(({grant,map})=>map.chapters.flatMap(c=>c.nodes.map(n=>({
        id:n.id,title:n.title,revisionId:n.revisionId,type:"conceptual",description:n.content,courseId:grant.courseId,
        classId:grant.classId,revision:grant.revision,authored:false})))):[]};
      case "course-map":{
        room.authorize(student);
        const e=room.edition(target);
        return {map:e.map,graph:e.graph,statuses:[],revision:e.grant.revision,...room.progress(e)};
      }
      case "delivery":room.authorize(student);return room.delivery(target);
      case "own-submission":case "submission":{
        room.authorize(a==="own-submission"?student:teacher);
        const entry=need(data.submissions.find(s=>s.id===target));
        if(teacher && entry.withdrawn_at)return {audit:{id:entry.id,createdAt:entry.created_at,withdrawnAt:entry.withdrawn_at}};
        return room.receipt(entry);
      }
      case "outputs":{
        room.authorize(student);
        if(!target)return {outputs:[],trace:[]};
        const d=room.delivery(target);
        if(d.releaseId!==q.get("releaseId"))throw new SampleError("所选任务版本已变化。");
        const version=q.get("snapshot");
        const list=room.available(d).filter(o=>!version || o.id===version);
        const outputs=list.map(({requestId:_,inputs:__,body,...row})=>version?{...row,body}:row);
        const trace=version?list.flatMap(o=>Object.entries(o.inputs).flatMap(([input,id])=>{
          const source=data.outputs.find(item=>item.id===id);
          if(!source)return [];
          const info=(row:typeof o)=>({id:row.id,title:need(room.rows.find(r=>r.id===row.delivery_id)).title,version:row.version});
          return [{...info(o),input,source_id:id,basis:o.body.runId?"local_run":"text"},
            {...info(source),input:null,source_id:null,basis:null}];
        })):[];
        return {outputs,trace};
      }
    }
  }
  if(student && method==="POST"){
    switch(a){
      case "start":{
        const row=need(room.rows.find(d=>d.id===target));
        const d=room.delivery(target);
        if(b.releaseId && b.releaseId!==row.releaseId || !deliveryActions(d).canStart)throw new SampleError(d.blocked??practiceConflict.submitted);
        row.started=true;return {started:true};
      }
      case "submit":return room.submit(target,b);
      case "withdraw":{
        const s=need(data.submissions.find(x=>x.id===b.id));
        need(room.rows.find(r=>r.id===s.delivery_id));
        s.withdrawn_at??=now();s.withdrawal_source="panel";return {saved:true};
      }
      case "reading-tick":case "complete-reading":{
        const edition=room.edition(b.accessId);
        const {grant,map}=edition;
        room.authorize(b.accessId===grant.id && !room.progress(edition).blocked?.includes(b.pointId));
        const point=need(map.chapters.flatMap(ch=>ch.nodes).find(n=>n.id===b.pointId));
        if(a==="reading-tick")return {token:point.id,elapsed:point.minimumReadingSeconds??5,required:point.minimumReadingSeconds??5};
        grant.readings={...grant.readings,[point.id]:Date.now()};return {completed:true};
      }
      case "save-input":case "save-output":return saveVersion(room,target,b,a==="save-input");
      case "revoke-output":{
        const d=room.delivery(target);
        room.authorize(d.releaseId===b.releaseId && deliveryActions(d).canStart);
        need(data.outputs.find(o=>o.id===b.snapshot && o.delivery_id===target)).revoked=true;
        return {ok:true};
      }
    }
  }
  room.authorize(teacher);
  if(get){
    switch(a){
      case "owned-courses":return {learningPoints:true,courses:data.books.map(book=>{
        const r=book.draft?.previewRuntime??book.source,id=r.course.id;
        return {id,title:r.course.title,goal:r.course.targetOutcome,chapters:r.chapters.length,
          knowledge:new Set(r.curriculumCoverages.map(c=>c.nodeId)).size,tasks:r.assignments.length,ready:r.assignments.length,
          lifecycle:r.course.lifecycle,class_scoped:true,edition:data.editions.find(e=>e.grant.courseId===id)?.grant.revision??null,
          revision:book.draft?.revision??0};
      })};
      case "classes":return {classes:data.classes};
      case "groups":return {groups:room.groups()};
      case "roster":return room.roster(target);
      case "reusable-knowledge":{
        const point=sampleGraph.nodes.find(n=>n.id===target && n.status==="active" && n.scope==="global");
        const revisionId=point?.currentRevisionId;
        if(q.has("copyRevision")){
          if(!revisionId || q.get("copyRevision")!==revisionId)
            throw new SampleError("原文已更新，请先检查内容更新，再创建副本。");
          return {paths:sampleMicro.knowledgeId===target?[sampleMicro]:[]};
        }
        if(!point || !revisionId)return {title:null};
        const {title,description}=point;
        return {title,reference:{revisionId,title,description,supplement:""}};
      }
      case "reusable-points":return {points:sampleGraph.nodes.filter(n=>n.title.includes(q.get("q")??""))
        .map(n=>({id:n.id,title:n.title,revisionId:n.currentRevisionId})),more:false};
      case "task-editions":return {editions:room.rows.filter(d=>d.courseId===course && d.taskId===q.get("task")).map(d=>({...d,id:d.releaseId}))};
      case "preview":return project(room.book(course));
      case "teaching-edition":{
        const revision=Number(q.get("revision"));
        if(q.get("scope")==="class"){
          const options=data.editions.filter(e=>e.grant.courseId===course);
          const e=need(options.find(e=>e.grant.revision===revision&&(!q.get("classId")||e.grant.classId===q.get("classId"))));
          const tasks=e.rows.map(d=>({...room.task(d),roundNumber:d.roundNumber,releaseId:d.releaseId}));
          return {map:e.map,graph:e.graph,requirements:e.map,paths:e.paths??[],micro:e.grant.micro??[],tasks,revision,independent:e.tasks.filter(t=>e.privateIds.includes(t.id)),
            versions:options.map(x=>x.grant.revision),classId:e.grant.classId,classes:[{id:e.grant.classId,name:e.grant.className}],
            reviewable:tasks.map(t=>t.id)} satisfies TeachingEdition;
        }
        const p=project(room.book(course));
        const tasks=p.tasks.filter(t=>room.practice.requiresSubmission(course,t.id));
        return {source:"draft",requirements:p.map,graph:p.graph,revision:p.revision,tasks,paths:p.paths,
          micro:p.paths.map(path=>({id:path.id,draftId:path.id,revision:p.revision,title:path.title,
            sourceCourseId:path.courseId,pointId:path.knowledgeId,required:path.required,available:true})),
          independent:p.tasks.filter(t=>!tasks.includes(t)),reviewable:tasks.map(t=>t.id)} satisfies TeachingPlan;
      }
    }
  }
  if(method==="POST"){
    switch(a){
      case "publish":return room.publish(b);
      case "review":return room.grade(target,b.judgments,b.feedback);
      case "save-class":{
        const item={id:b.id||crypto.randomUUID(),name:b.name,students:b.students??classroom.students};
        data.classes=[item,...data.classes.filter(c=>c.id!==item.id)];
        return {id:item.id};
      }
    }
  }
}

async function saveVersion(room:Classroom,target:string,b:Body,self:boolean){
  const actor=room.actor,d=room.delivery(target);
  room.authorize(d.releaseId===b.releaseId && deliveryActions(d).canStart);
  const outputId=self?selfPort(b.input):b.outputId;
  const sources=b.sources??{};
  const old=room.data.outputs.filter(o=>o.delivery_id===target && o.output_id===outputId);
  const digest=await inputDigest({body:b.body,sources});
  const prior=old.find(o=>o.requestId===b.requestId);
  if(prior){
    if(prior.digest!==digest || prior.revoked)throw new SampleError(practiceConflict.key);
    return {id:prior.id,version:prior.version};
  }
  try{
    const body=self?selfInputSnapshot(d.task,b.input,b.body):readOutputSnapshot(d.task,outputId,b.body);
    if(!self)await checkInputs(d,room.available(d),sources,{
      text:d.task.mode==="instruction"?String(body.value):undefined,run:b.run,definition:body.type==="workflow",
    });
    room.authorize(room.actor===actor && room.student);
    const id=crypto.randomUUID(),version=old.length+1;
    room.data.outputs.unshift({id,requestId:b.requestId,delivery_id:target,task_id:d.task.id,output_id:outputId,
      version,created_at:now(),body,inputs:sources,digest});
    return {id,version};
  }catch{throw new SampleError("请核对内容和使用的版本后再保存。");}
}
