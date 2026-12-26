/** Presentation groups by exact course ID only. Keep each authorized scope
 * and its own version, title, progress, destination and return location. */
export function courseGroups<T extends {courseId:string;courseTitle:string}>(items:readonly T[]){
  const groups=new Map<string,{id:string;title:string;items:T[]}>();
  for(const item of items){
    const group=groups.get(item.courseId)??{id:item.courseId,title:item.courseTitle,items:[]};
    group.items.push(item);
    groups.set(item.courseId,group);
  }
  return [...groups.values()];
}

export function activityScope(courseId:string,assignmentId:string,classId?:string,actionRunId?:string) {
  if(actionRunId)return JSON.stringify([courseId,null,assignmentId,actionRunId]);
  return JSON.stringify([courseId,classId??null,assignmentId]);
}

export function taskHistoryUrl(courseId:string,assignmentId:string,classId?:string) {
  return "/records?"+new URLSearchParams({course:courseId,activity:activityScope(courseId,assignmentId,classId),history:"1"});
}
