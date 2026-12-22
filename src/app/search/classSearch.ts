import type { StudentCourseGroup } from "@/features/course/classroom/courseCatalog";
import type { ClassCourseCount } from "@/features/course/classroom/useStudentCourseCatalog";
import { currentTasks } from "@/features/course/classroom/studentCourseTasks";
import type { CourseSearchItem } from "./globalSearch";

/** Links always carry an issued access or delivery, including for public points. */
export function classSearchItems(groups:StudentCourseGroup[], counts:ClassCourseCount[], details:boolean):CourseSearchItem[] {
  return groups.flatMap(group=>{
    const {courseTitle,className,revision,deliveryId}=group;
    const count=counts.find(c=>c.classId===group.classId && c.courseId===group.courseId && c.revision===revision);
    const course:CourseSearchItem={
      id:"class:"+deliveryId,title:courseTitle,meta:className+" · 第 "+revision+" 版",
      path:"/classwork/"+encodeURIComponent(deliveryId)+"/course",state:"active",
      keywords:[className,courseTitle],updatedAt:group.deliveredAt,
      progress:count?.knowledgeCount ? count.learnedCount/count.knowledgeCount : 0,
    };
    if(!details)return [course];
    const points=(count?.sections??[]).map(({id,title,chapter})=>({
      ...course,id:JSON.stringify(["point",deliveryId,id]),title,
      keywords:[...course.keywords,chapter],meta:course.meta+" · "+courseTitle+" · "+chapter,
      path:course.path+"?"+new URLSearchParams({point:id}),
    }));
    const tasks=currentTasks(group.deliveries).map(d=>({
      ...course,id:"task:"+d.id,title:d.title,updatedAt:d.publishedAt,
      keywords:[d.className,d.courseTitle],
      meta:d.className+" · 第 "+d.revision+" 版 · "+d.courseTitle+" · 第 "+(d.roundNumber??1)+" 轮",
      path:"/classwork/"+encodeURIComponent(d.id)+"/course?"+new URLSearchParams({task:d.id}),
    }));
    return [course,...points,...tasks];
  });
}
