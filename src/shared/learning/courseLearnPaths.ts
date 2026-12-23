/** Only paths already readable by the learner may enter this projection. */
export type CourseLearnPath = {
  id: string;
  courseId?: string;
  referenceCourseIds?: readonly string[];
  classEdition?: boolean;
  scope: string;
  status: string;
  mode: string;
  required: boolean;
  title: string;
  estimatedMinutes?: number;
};

/** A class edition is frozen to its grant, even when its course also has a public route. */
export function selectCourseLearnPath<T extends CourseLearnPath>(
  paths: readonly T[], courseId: string, completed: (id:string)=>boolean, preferredId?: string
) {
  const visible=paths.filter(p=>!p.classEdition && p.status==="published" && p.mode==="learn"
    && (p.courseId===courseId || p.referenceCourseIds?.includes(courseId) || (!p.courseId && p.scope==="global")));
  const required=visible.filter(p=>p.required).sort((a,b)=>
    Number(!!a.courseId)-Number(!!b.courseId) || a.id.localeCompare(b.id));
  const pending=required.find(p=>!completed(p.id));
  const selected=pending ?? required[0] ?? visible.find(p=>p.id===preferredId)
    ?? visible.find(p=>p.courseId===courseId) ?? visible[0];
  const asset=selected && {
    pathId:selected.id,title:selected.title,estimatedMinutes:selected.estimatedMinutes,
    pendingRequired:!!pending, required:required.length>0
  };
  return {pending,asset,visible};
}
