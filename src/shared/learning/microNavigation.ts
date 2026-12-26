export function createMicroLearningNavigation(knowledgeId:string, options:{courseId?:string;classAccessId?:string;pathId?:string;returnTo:string;standalone?:boolean;revision?:number}) {
  const params=new URLSearchParams();
  if(options.courseId)params.set("courseId",options.courseId);
  if(options.classAccessId)params.set("classAccessId",options.classAccessId);
  if(options.pathId)params.set("pathId",options.pathId);
  if(options.standalone && !options.courseId) {
    params.set("standalone","1");
  }
  if(options.revision!==undefined && options.pathId) params.set("revision",String(options.revision));
  const search=params.toString();
  return {to:`/learn/micro/${encodeURIComponent(knowledgeId)}${search?`?${search}`:""}`,state:{returnTo:options.returnTo}};
}
