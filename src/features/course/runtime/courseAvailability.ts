/** A missing route is an availability issue only in an authorised,
 * published platform edition. The full runtime validator still owns invalid
 * references, malformed rows and unpublished editing containers. */
type Route={
  curriculum?:unknown;
  chapters:unknown[];
  lessons:unknown[];
  curriculumCoverages:unknown[];
};
export function missingRoute(route:Route|null){
  if(!route || route.curriculum==null)return "curriculum";
  if(!Array.isArray(route.chapters) || !Array.isArray(route.lessons) ||
     !Array.isArray(route.curriculumCoverages))return;
  if(route.curriculumCoverages.length)return;
  if(!route.lessons.length)return route.chapters.length?"lessons":"chapters";
  if(route.chapters.length)return "coverage";
}

export function publishedRouteIssue(runtime:Route & {
  course:{courseType?:string;lifecycle?:string;classScoped?:boolean};
}){
  const c=runtime.course;
  if(c.lifecycle==="published" && (c.courseType??"standard")==="standard" && !c.classScoped)
    return missingRoute(runtime);
}

export type CourseIssue={
  courseId:string;
  title:string;
  reason:NonNullable<ReturnType<typeof missingRoute>>;
  hasDraft:boolean;
};

/** An inaccessible pin must mask any older public copy of the same course.
 * Select the version first and then check structural availability. */
export function availablePublishedCourses<T extends Parameters<typeof publishedRouteIssue>[0]&{course:{id:string}}>(
  published:T[],authorized:T[],excluded:readonly string[]=[],
){
  const selected=new Map([...published,...authorized].map(runtime=>[runtime.course.id,runtime]));
  for(const id of excluded)selected.delete(id);
  return [...selected.values()].filter(runtime=>!publishedRouteIssue(runtime));
}
