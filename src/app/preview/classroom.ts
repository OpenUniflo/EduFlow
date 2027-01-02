import { studentTrialPath } from "@/features/course/authoring/exerciseScoring";
import { publicTask } from "@/features/course/classroom/assessment";
import { canManageCourses } from "@/features/auth/capabilities";
import type { AuthSession } from "@/features/auth/types";
import type { PracticePreviewSource } from "@/features/course/classroom/practicePreviewContext";
import { practiceMetrics, type PracticeDelivery, type PracticeGroup, type PracticeReceipt } from "@/features/course/classroom/model";
import { activePointScope, issuedPracticeRules, issuedEligibility } from "@/features/course/classroom/issuedPractice";
import { classPointProgress, prerequisiteStatuses } from "@/features/course/classroom/classPointProgress";
import { deliveryActions, practiceConflict, receiptReview } from "@/shared/learning/practiceLifecycle";
import { reviewDecision } from "@/shared/learning/reviewDecision";
import { classroom, samplePublicCourse, personalCourses, sampleLearned } from "@/demo/preview/classroom/catalog";
import { issuedOutputSources } from "@/shared/learning/deliveryVersion";
import { inputDigest } from "@/features/course/learningPoints/runBinding";
import { publicationSources } from "@/features/course/classroom/practicePresentation";
import { handIn,type HandIn } from "./submissions";
import { issue, names, newWorkspace, project, type Delivery, type Edition, type Entry, type Workspace } from "@/demo/preview/classroom/edition";

export type Actor = {userId:string;profile:Pick<AuthSession,"role"|"capabilities">&{displayName:string}};
export class SampleError extends Error {
  constructor(message:string,readonly status=409){super(message);}
}
export function need<T>(value:T|undefined){
  if(value===undefined)throw new SampleError("没有找到对应的示例内容。",404);
  return value;
}

export const now=()=>new Date().toISOString();
const byRequest=(course:string,group:string,id:string)=>JSON.stringify([course,group,id]);
const points=(e:Edition)=>e.map.chapters.flatMap(ch=>ch.nodes);

// There is only one delivery per learner and round. New editions replace
// unopened questions, while started work stays on its original release.
function roundDeliveries(rows:Delivery[]){
  const active=new Map<string,Delivery>();
  for(const row of rows){
    const key=JSON.stringify([row.roundId,row.student.id]);
    if(!active.has(key) || row.started)active.set(key,row);
  }
  return [...active.values()];
}

export class Classroom {
  actor?:Actor;
  private pending=new Map<string,Record<string,boolean>>();
  constructor(public data:Workspace=newWorkspace(),private remember:(data:Workspace)=>void=()=>{}){}
  get teacher(){return canManageCourses(this.actor?.profile);}
  get student(){return this.actor?.profile.role==="student" && !this.teacher;}
  get rows(){return roundDeliveries(this.data.editions.flatMap(e=>e.rows));}
  get reviewRows(){return roundDeliveries(this.data.editions.flatMap(e=>[...e.rows,...e.peerRows]));}
  get courses(){return [samplePublicCourse,...(this.student?personalCourses(need(this.actor).userId):[])]}
  book(id:string){ return need(this.data.books.find(b=>b.source.course.id===id)); }
  edition(id:string){return need(this.data.editions.find(e=>e.grant.id===id || e.rows.some(d=>d.id===id) || this.teacher && e.peerRows.some(d=>d.id===id)));}
  private byVersion(course:string,revision:string|number,group?:string){
    return this.data.editions.find(({grant:g})=>g.classId===group && g.courseId===course && g.revision===revision);
  }
  authorize(allowed:boolean){if(!allowed)throw new SampleError("当前账号无法执行此操作。",403);}
  changeAccount(actor?:Actor){this.pending.clear();this.actor=actor;}
  private changePlan(id:string,update:(plan:Workspace["books"][number]["plan"])=>void){
    this.authorize(this.teacher);
    const book=this.book(id);
    update(book.plan);
    this.remember(this.data);
  }
  readonly practice:PracticePreviewSource={
    entry:"/archive?focus=me",
    trial:(access,path)=>{
      if(!this.student)return;
      const edition=this.data.editions.find(e=>e.grant.id===access);
      const allowed=edition?.grant.micro?.find(p=>p.id===path&&p.available);
      const current=allowed?edition?.paths?.find(p=>p.id===path&&p.revision===allowed.revision&&p.knowledgeId===allowed.pointId):undefined;
      return current && studentTrialPath(current);
    },
    milestones:{
      read:(id,revision,group)=> {
        if(!this.actor)return new Map();
        if(revision==="draft")return this.teacher?names(this.book(id)):new Map();
        return new Map(this.byVersion(id,revision,group)?.marks??[]);
      },
      progress:(id,revision,group)=>revision==="draft" && this.teacher ? this.book(id).plan.links :
        this.byVersion(id,revision,group)?.links??[],
      mark:(course,task,enabled)=>this.changePlan(course,p=>{
        p.marked=enabled?[...new Set([...p.marked,task])]:p.marked.filter(id=>id!==task);
        if(!enabled)p.links=p.links.filter(e=>e.source!==task&&e.target!==task);
      }),
      saveProgress:(course,links)=>this.changePlan(course,p=>{p.links=structuredClone(links);}),
    },
    requiresSubmission:(course,id)=>this.data.books.find(b=>b.source.course.id===course)?.plan.required[id]??true,
    setRequiresSubmission:(course,id,value)=>this.changePlan(course,p=>{p.required[id]=value;}),
    publish:(course,group,choices,id)=>{
      this.authorize(this.teacher);
      this.pending.set(byRequest(course,group,id),choices);
    },
    independent:(scope,id)=>{
      if(!this.student || scope.owner!==this.actor?.userId)return;
      const e=scope.kind==="class"?this.byVersion(scope.courseId,scope.revision,scope.classId):undefined;
      const source=this.courses.find(r=>r.course.id===scope.courseId && r.revision===scope.revision && r.course.lifecycle==="published");
      const task=scope.kind==="class" ? e && e.grant.id===scope.accessId && e.privateIds.includes(id) &&
        e.tasks.find(t=>t.id===id) : source &&
        project({source,draft:null,plan:{required:{},marked:[],links:[]}}).tasks.find(t=>t.id===id);
      if(!task || e && this.progress(e).blocked?.some(point=>task.knowledge.some(k=>k.id===point)))return;
      const key=JSON.stringify([scope.owner,scope.courseId,scope.revision,e?.grant.id,id]);
      const actor=this.actor;
      return {task:publicTask(task),read:()=>this.actor===actor?this.data.answers[key]:undefined,save:answer=>{
        this.authorize(this.actor===actor && this.student);
        this.data.answers[key]=answer;
        this.remember(this.data);
      }};
    },
  };
  publish(body:{course:string;classId:string;requestId:string;revision:number;taskIds:string[];mode:string;digest:string}){
    this.authorize(this.teacher);
    const {course,classId,requestId,revision,taskIds}=body;
    const previous=this.data.editions.find(e=>e.requestId===requestId && e.grant.classId===classId && e.grant.courseId===course);
    if(previous)return {count:previous.rows.length,revision:previous.grant.revision};
    const book=this.book(course);
    const p=project(book);
    if(p.revision!==revision || p.digest!==body.digest || p.issues.length)throw new SampleError("草稿已变化或尚未就绪，请重新核对。");
    const group=need(this.data.classes.find(c=>c.id===classId));
    const key=byRequest(course,classId,requestId);
    const settings=this.pending.get(key);
    const choices=Object.fromEntries(taskIds.map(id=>[id,settings?.[id]??book.plan.required[id]??true]));
    const edition=issue(book,group,choices,this.data.editions,requestId,body.mode);
    if(edition.tasks.length!==taskIds.length)throw new SampleError("任务范围有变，请重新核对。");
    const assigned=roundDeliveries([...edition.rows,...this.rows]).filter(row=>edition.rows.includes(row));
    for(const round of new Set(assigned.map(r=>r.roundNumber))){
      const ids=new Set(assigned.filter(r=>r.roundNumber===round).map(r=>r.taskId));
      const issued=edition.tasks.filter(t=>ids.has(t.id));
      if(publicationSources(issued,p.tasks,[],course,classId).length)
        throw new SampleError("本轮缺少可用的来源任务。若来源已在旧版开始，请一同开启新一轮。");
    }
    this.data.editions.unshift(edition);
    this.pending.delete(key);
    return {count:edition.rows.length,revision:edition.grant.revision};
  }
  history(id:string){return this.data.submissions.filter(s=>s.delivery_id===id);}
  task(row:Delivery){
    const task=need(this.edition(row.id).tasks.find(t=>t.id===row.taskId));
    return this.teacher?task:publicTask(task);
  }
  review(s:Entry){
    const row=need(this.reviewRows.find(r=>r.id===s.delivery_id));
    const t=this.task(row);
    return receiptReview({scope:"class",current:this.history(row.id).find(x=>!x.withdrawn_at)?.id===s.id,
      withdrawnAt:s.withdrawn_at,status:s.status,hasQuestion:!!t.title,criteria:t.acceptanceCriteria,resultAvailable:true});
  }
  summary(s:Entry):PracticeReceipt {
    const {id,status,created_at,metrics,feedback,withdrawn_at,withdrawal_source,criterionReview,reviewed_at,work}=s;
    return {id,status,created_at,metrics,feedback,withdrawn_at,withdrawal_source,criterionReview,reviewed_at,work,
      review:this.teacher?this.review(s):undefined};
  }
  current(d:Delivery){
    const latest=this.history(d.id).find(s=>!s.withdrawn_at);
    const {student:_,...delivery}=d;
    return {...delivery,latest:latest?this.summary(latest):null};
  }
  progress(e:Edition){
    return classPointProgress(classroom.students[0].id,e.grant,e.map,e.rows.map(d=>this.current(d)),e.grant.revision,
      new Set(sampleLearned),new Set(),activePointScope(e.graph));
  }
  mine(){
    const editions=this.student?this.data.editions:[];
    return {access:editions.map(e=>e.grant),deliveries:this.student?this.rows.map(d=>this.current(d)):[],
      counts:editions.map(e=>{
        const state=this.progress(e);
        return {...e.grant,knowledgeCount:points(e).length,chapterCount:e.map.chapters.length,
          learnedCount:state.learned.length,points:state,sections:e.map.chapters.flatMap(c=>c.nodes.map(n=>({id:n.id,title:n.title,chapter:c.title})))};
      })};
  }
  groups():PracticeGroup[]{
    return [...new Map([...this.rows].reverse().map(d=>[d.roundId,d])).values()].map(row=>{
      const roster=this.roster(row.roundId);
      const statuses=roster.rows.map(d=>d.latest?.status);
      const {student:_,...delivery}=row;
      return {...delivery,id:row.roundId,taskTitle:row.title,deliveredVersions:Object.keys(roster.requirements).map(Number),
        pending:statuses.filter(v=>v==="submitted").length,accepted:statuses.filter(v=>v==="accepted").length,
        submitted:statuses.filter(Boolean).length,count:statuses.length};
    }).sort((a,b)=>b.pending-a.pending || b.publishedAt.localeCompare(a.publishedAt));
  }
  roster(id:string){
    const rows=this.reviewRows.filter(row=>row.roundId===id);
    need(rows[0]);
    const roster=rows.map(row=>{
      const latest=this.current(row).latest;
      return {id:row.id,student:row.student.name,version:row.revision,latest,started:row.started,
        versions:this.history(row.id).filter(s=>!s.withdrawn_at && s.id!==latest?.id).map(s=>this.summary(s))};
    });
    return {requirements:Object.fromEntries(rows.map(d=>[d.revision,this.task(d)])),rows:roster};
  }
  receipt(s:Entry){
    const row=need((this.teacher?this.reviewRows:this.rows).find(d=>d.id===s.delivery_id));
    const review=this.teacher?this.review(s):undefined;
    const {requestId:_,requestKey:__,inputs,...submission}=s;
    return {review,inputs,outputSources:inputs?.length?this.sources(row):undefined,readOnly:!!review&&!review.canGrade,releaseId:row.releaseId,versions:this.history(row.id).map(h=>this.summary(h)),
      roundId:row.roundId,roundNumber:row.roundNumber,studentId:row.student.id,student:row.student.name,
      className:row.className,task:this.task(row),revision:row.revision,submission:{...submission,review}};
  }
  private sources(row:Delivery){
    const e=this.edition(row.id);
    const rows=this.reviewRows.filter(d=>d.student.id===row.student.id && d.classId===row.classId && d.courseId===row.courseId);
    return issuedOutputSources(rows,row.revision,row.roundNumber,this.task(row).outputContract?.references??[])
      .map(source=>({...source,outputContract:e.tasks.find(t=>t.id===source.id)?.outputContract}));
  }
  delivery(id:string):PracticeDelivery{
    const row=need(this.rows.find(d=>d.id===id));
    const current=this.current(row),task=this.task(row),e=this.edition(id);
    const rows=e.rows.map(d=>this.current(d));
    const ids=task.practicePointId?[task.practicePointId]:task.knowledge.map(n=>n.id);
    const gate=issuedPracticeRules(e.map,e.grant,new Set(sampleLearned),activePointScope(e.graph))(
      ids,new Set(this.progress(e).blocked),task.practicePointId?task.id:undefined);
    const eligibility=issuedEligibility(gate,{published:true,status:current.latest?.status??(row.started?"started":"not_started"),
      hardDependencyStatuses:prerequisiteStatuses(rows,current,task.prerequisites,row.revision,"class")});
    const outputSources=this.sources(row);
    return {...current,history:this.history(id).map(s=>this.summary(s)),task,outputSources,
      blocked:eligibility.reason,missingPoints:eligibility.missingPoints?.slice()};
  }
  available(d:PracticeDelivery){
    const ids=new Set([d.id,...d.outputSources?.map(s=>s.deliveryId)??[]]);
    return this.data.outputs.filter(o=>!o.revoked && ids.has(o.delivery_id));
  }
  async submit(id:string,b:HandIn){
    this.authorize(this.student);
    const actor=need(this.actor);
    const d=this.delivery(id);
    const {requestId}=b;
    if(!requestId || b.releaseId!==d.releaseId)throw new SampleError("发放版本已变化，请重新打开任务。");
    const requestKey=await inputDigest(b);
    const prior=this.history(id).find(s=>s.requestId===requestId);
    if(prior){
      if(requestKey!==prior.requestKey)throw new SampleError(practiceConflict.key);
      if(prior.withdrawn_at)throw new SampleError(practiceConflict.withdrawn);
      return {id:prior.id};
    }
    if(!deliveryActions(d).canSubmit)throw new SampleError(d.blocked??practiceConflict.start);
    const frozen=await handIn(actor.userId,d,b,this.available(d)).catch(()=>{
      throw new SampleError("回答、案例或使用的版本已变化，请核对后重新提交。");
    });
    this.authorize(this.actor===actor && this.student);
    const declarations=frozen.selectedResults?.caseResults??frozen.artifact?.caseResults??[];
    const metrics={...practiceMetrics([]),runs:declarations.length,cases:new Set(declarations.map(c=>c.caseId)).size};
    const entry:Entry={id:crypto.randomUUID(),requestId,requestKey,delivery_id:id,created_at:now(),status:"submitted",
      feedback:null,...structuredClone(frozen),runs:[],metrics};
    this.data.submissions.unshift(entry);
    return {id:entry.id};
  }
  grade(id:string,judgments:unknown,feedback:string){
    this.authorize(this.teacher);
    const s=need(this.data.submissions.find(x=>x.id===id));
    if(!feedback.trim())throw new SampleError("请填写总评。");
    const criteria=this.receipt(s).task.acceptanceCriteria.map(rubric=>({rubric}));
    const result=reviewDecision(criteria,judgments);
    if(!result || !this.review(s).canGrade)throw new SampleError("请重新核对提交和评价标准。");
    Object.assign(s,{feedback,criterionReview:result.judgments,status:result.status,reviewed_at:now()});
    return {saved:true,receipt:this.summary(s)};
  }
}
