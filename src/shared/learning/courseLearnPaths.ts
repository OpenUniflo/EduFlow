/** Only paths already readable by the learner may enter this projection. */
export type CourseLearnPath = {
  id:string; revision?:number; courseId?:string; referenceCourseIds?:readonly string[];
  classEdition?:boolean; scope:string; status:string; mode:string; required:boolean;
  title:string; estimatedMinutes?:number;
};
export type IssuedMicroPath={
  id:string; revision:number; sourceCourseId?:string; required:boolean; available:boolean;
  started:boolean; completedAt?:number; title?:string; estimatedMinutes?:number;
};
export type IssuedMicroPoint={
  courseId:string; revision:string; pointId:string; binding:"edition"|"legacy"|"empty"|"unknown";
  paths:IssuedMicroPath[];
};

export function matchesIssuedPath(path:CourseLearnPath,source:IssuedMicroPath){
  return source.available && path.id===source.id && path.revision===source.revision &&
    path.courseId===source.sourceCourseId && path.required===source.required &&
    path.mode==="learn" && !path.classEdition && path.status==="published" &&
    path.scope===(source.sourceCourseId?"course":"global");
}

/** A frozen empty list is authoritative. Only courses without a manifest
 * may use their live catalog, including the personal reference mechanism. */
export function selectCourseLearnPath<T extends CourseLearnPath>(
  paths: readonly T[], courseId:string, completed:(id:string)=>boolean, preferredId?:string, issued?:IssuedMicroPoint
) {
  if(issued && (issued.courseId!==courseId || issued.binding==="unknown" || issued.binding==="empty" && issued.paths.length))issued={...issued,binding:"unknown",paths:[]};
  const visible=paths.filter(p=>!p.classEdition && p.status==="published" && p.mode==="learn" &&
    (issued ? issued.courseId===courseId && issued.paths.some(item=>matchesIssuedPath(p,item))
      : p.courseId===courseId || p.referenceCourseIds?.includes(courseId) || (!p.courseId && p.scope==="global")));
  const done=(id:string)=>issued ? issued.paths.some(p=>p.id===id && p.completedAt!==undefined) : completed(id);
  const required=visible.filter(p=>p.required).sort((a,b)=>
    Number(!!a.courseId)-Number(!!b.courseId) || a.id.localeCompare(b.id));
  const missing=issued?.paths.find(p=>p.required && !done(p.id) && !visible.some(path=>path.id===p.id));
  const issue=issued?.binding==="unknown" ? "unknown" as const : missing ? "unavailable" as const : undefined;
  const pending=issue?undefined:required.find(p=>!done(p.id));
  const selected=pending ?? visible.find(p=>p.id===preferredId) ?? required[0]
    ?? visible.find(p=>p.courseId===courseId) ?? visible[0];
  const asset=issued ? {
    pathId:issue?undefined:selected?.id,title:selected?.title,estimatedMinutes:selected?.estimatedMinutes,
    pendingRequired:!!pending || !!issue,required:!!issue || issued.paths.some(p=>p.required),issue,
    started:issued.paths.some(p=>p.started),facts:issued.paths.map(p=>{
      const current=visible.find(path=>path.id===p.id);
      return {...p,available:!!current,complete:p.completedAt!==undefined,
        title:p.title??current?.title,estimatedMinutes:p.estimatedMinutes??current?.estimatedMinutes};
    }),
    courseRevision:issued.revision,
  } : selected && {
    pathId:selected.id,title:selected.title,estimatedMinutes:selected.estimatedMinutes,
    pendingRequired:!!pending,required:required.length>0
  };
  return {pending,asset,visible,done,issue};
}
