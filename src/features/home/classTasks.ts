import { satisfiesReceipt } from "@/features/learning/state/pointProgress";
import { currentTasks } from "@/features/course/classroom/studentCourseTasks";
import type { StudentCourseGroup } from "@/features/course/classroom/courseCatalog";
import type { ClassCourseCount } from "@/features/course/classroom/useStudentCourseCatalog";
import { TASK_URGENCY, type MyTaskOverview } from "./myPanelProjection";

export function panelTasks(tasks:MyTaskOverview[], groups:StudentCourseGroup[],counts:ClassCourseCount[]) {
  const rows:Array<MyTaskOverview & {deliveryId?:string}> = tasks.filter(t=>!groups.some(g=>g.courseId===t.courseId && g.deliveries.some(d=>d.taskId===t.assignmentId)));
  for(const group of groups){
    const count=counts.find(c=>c.classId===group.classId && c.courseId===group.courseId && c.revision===group.revision);
    const plan=count?.tasks??[];
    const current=currentTasks(group.deliveries);
    const next=count?.points ? plan.find(t=>t.id===count.points?.nextTaskId) : plan.find(t=>t.required!==false && current.some(d=>d.taskId===t.id && !satisfiesReceipt(
      d.latest?.status,!!d.latest?.withdrawn_at,t.completionCriterion??"submitted")));
    for(const d of current){
      const status=(d.latest?.withdrawn_at ? undefined : d.latest?.status)??(d.started?"started":"not_started");
      if(status==="accepted" || (status==="not_started" && d.taskId!==next?.id))continue;
      const required=plan.find(t=>t.id===d.taskId)?.required;
      rows.push({id:"delivery:"+d.id,deliveryId:d.id,courseId:d.courseId,courseTitle:d.courseTitle+" · "+d.className+
        (required===undefined?"":required?" · 必做":" · 选做"),assignmentId:d.taskId,title:d.title,status,
        kind:status==="needs_revision"?"needs_revision":status==="started"?"in_progress":status==="submitted"?"pending":"next",
        updatedAt:d.latest?.created_at??d.roundOpenedAt??d.publishedAt});
    }
  }
  return rows.sort((a,b)=>TASK_URGENCY[a.kind]-TASK_URGENCY[b.kind] || (b.updatedAt??"").localeCompare(a.updatedAt??""));
}
