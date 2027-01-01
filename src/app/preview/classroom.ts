import { canManageCourses } from "@/features/auth/capabilities";
import type { AuthSession } from "@/features/auth/types";
import type { PracticePreviewSource } from "@/features/course/classroom/practicePreviewContext";
import { practiceMetrics, type PracticeDelivery, type PracticeGroup, type PracticeReceipt } from "@/features/course/classroom/model";
import { activePointScope } from "@/features/course/classroom/issuedPractice";
import { classPointProgress } from "@/features/course/classroom/classPointProgress";
import { deliveryActions, practiceConflict, receiptReview } from "@/shared/learning/practiceLifecycle";
import { reviewDecision } from "@/shared/learning/reviewDecision";
import { classroom, samplePublicCourse } from "@/demo/preview/classroom/catalog";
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

export class Classroom {
  actor?:Actor;
  private pending=new Map<string,Record<string,boolean>>();
  constructor(public data:Workspace=newWorkspace(),private remember:(data:Workspace)=>void=()=>{}){}
  get teacher(){return canManageCourses(this.actor?.profile);}
  get student(){return this.actor?.profile.role==="student" && !this.teacher;}
  get rows(){return this.data.editions.flatMap(e=>e.rows);}
  book(id:string){ return need(this.data.books.find(b=>b.source.course.id===id)); }
  edition(id:string){return need(this.data.editions.find(e=>e.grant.id===id || e.rows.some(d=>d.id===id)));}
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
      const task=scope.kind==="class" ? e && e.grant.id===scope.accessId && e.privateIds.includes(id) &&
        e.tasks.find(t=>t.id===id) : scope.courseId===samplePublicCourse.course.id && scope.revision===samplePublicCourse.revision &&
        project({source:samplePublicCourse,draft:null,plan:{required:{},marked:[],links:[]}}).tasks.find(t=>t.id===id);
      if(!task)return;
      const key=JSON.stringify([scope.courseId,scope.revision,e?.grant.id,id]);
      const actor=this.actor;
      return {task,read:()=>this.actor===actor?this.data.answers[key]:undefined,save:answer=>{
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
    this.data.editions.unshift(edition);
    this.pending.delete(key);
    return {count:edition.rows.length,revision:edition.grant.revision};
  }
  history(id:string){return this.data.submissions.filter(s=>s.delivery_id===id);}
  task(row:Delivery){return need(this.edition(row.id).tasks.find(t=>t.id===row.taskId));}
  review(s:Entry){
    const row=need(this.rows.find(r=>r.id===s.delivery_id));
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
    return {...d,latest:latest?this.summary(latest):null};
  }
  progress(e:Edition){
    return classPointProgress(classroom.students[0].id,e.grant,e.map,e.rows.map(d=>this.current(d)),e.grant.revision,
      new Set(),new Set(),activePointScope(e.graph));
  }
  mine(){
    const editions=this.student?this.data.editions:[];
    return {access:editions.map(e=>e.grant),deliveries:editions.flatMap(e=>e.rows.map(d=>this.current(d))),
      counts:editions.map(e=>{
        const state=this.progress(e);
        return {...e.grant,knowledgeCount:points(e).length,chapterCount:e.map.chapters.length,
          learnedCount:state.learned.length,points:state,sections:e.map.chapters.flatMap(c=>c.nodes.map(n=>({id:n.id,title:n.title,chapter:c.title})))};
      })};
  }
  groups():PracticeGroup[]{
    return [...new Map([...this.rows].reverse().map(d=>[d.roundId,d])).values()].map(row=>{
      const status=this.current(row).latest?.status;
      return {...row,id:row.roundId,taskTitle:row.title,deliveredVersions:this.rows.filter(r=>r.roundId===row.roundId).map(r=>r.revision),
        pending:Number(status==="submitted"),accepted:Number(status==="accepted"),submitted:Number(!!status),count:1};
    }).sort((a,b)=>b.pending-a.pending || b.publishedAt.localeCompare(a.publishedAt));
  }
  roster(id:string){
    const rows=this.rows.filter(row=>row.roundId===id);
    const row=need(rows[0]);
    const latest=this.current(row).latest;
    return {requirements:Object.fromEntries(rows.map(d=>[d.revision,this.task(d)])),rows:[
      {id:row.id,student:classroom.students[0].name,version:row.revision,latest,started:row.started,
        versions:rows.flatMap(d=>this.history(d.id).filter(s=>s.id!==latest?.id).map(s=>this.summary(s)))}]};
  }
  receipt(s:Entry){
    const row=need(this.rows.find(d=>d.id===s.delivery_id));
    const review=this.teacher?this.review(s):undefined;
    return {review,readOnly:!!review&&!review.canGrade,releaseId:row.releaseId,versions:this.history(row.id).map(h=>this.summary(h)),
      roundId:row.roundId,roundNumber:row.roundNumber,studentId:classroom.students[0].id,student:classroom.students[0].name,
      className:row.className,task:this.task(row),revision:row.revision,submission:{...s,review}};
  }
  delivery(id:string):PracticeDelivery{
    const row=need(this.rows.find(d=>d.id===id));
    return {...this.current(row),history:this.history(id).map(s=>this.summary(s)),task:this.task(row),outputSources:[],blocked:null};
  }
  submit(id:string,requestId:string,response:Entry["response"]){
    this.authorize(this.student);
    const prior=this.history(id).find(s=>s.requestId===requestId);
    if(prior){
      if(JSON.stringify(response)!==JSON.stringify(prior.response))throw new SampleError(practiceConflict.key);
      return {id:prior.id};
    }
    const row=need(this.rows.find(d=>d.id===id));
    if(!response || response.kind!=="answer" || !response.text?.trim())throw new SampleError("请先填写回答。");
    const allowed=deliveryActions(this.current(row));
    if(!allowed.canSubmit)throw new SampleError(allowed.viewOnly?practiceConflict.submitted:practiceConflict.start);
    const entry:Entry={id:crypto.randomUUID(),requestId,delivery_id:id,created_at:now(),status:"submitted",
      feedback:null,response,runs:[],metrics:practiceMetrics([])};
    this.data.submissions.unshift(entry);
    row.started=true;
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
