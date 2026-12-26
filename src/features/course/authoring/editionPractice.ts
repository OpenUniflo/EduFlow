import {sameInput,type PracticeCase} from "../classroom/model.js";
import type {CourseRuntimeData} from "../runtime/courseRuntime.js";

export type EditionPractice={
  course_id:string;
  revision:string;
  unassigned:(Pick<CourseRuntimeData,"assignments"> &
    Partial<Pick<CourseRuntimeData,"assignmentDependencies"|"assignmentOutcomeCompositions">>)|null;
  answers:Array<{task:string;template:string;sample:string;input:PracticeCase["input"];expected:PracticeCase["expected"]}>;
};

/** A declared position must be checked even when its target is no longer in
 * the course. Multiple links to one task never create more assignments. */
export function arrangedPracticeIds(runtime:Pick<CourseRuntimeData,"assignments"|"assignmentCoverages">) {
  const linked=new Set(runtime.assignmentCoverages.map(c=>c.assignmentId));
  return new Set(runtime.assignments.filter(t=>t.pointPlacement!==undefined || linked.has(t.id)).map(t=>t.id));
}

/** Never enrich a learner projection in place. Only an authorized editor
 * restores unassigned work. Re-listing reuses the existing assigned tasks. */
export function editionPractice(base:CourseRuntimeData,source:EditionPractice|undefined,editor:boolean):CourseRuntimeData {
  if(!source)return base;
  const changed=()=>new Error("课程或任务与原发布版本不一致，请刷新后核对。");
  if(source.course_id!==base.course.id || source.revision!==base.revision)throw changed();
  const held=editor ? source.unassigned : null;
  const seen=new Set(base.assignments.map(task=>task.id));
  for(const task of held?.assignments??[]){
    if(task.courseId!==base.course.id || !task.id || task.pointPlacement || seen.has(task.id))throw changed();
    seen.add(task.id);
  }
  const restored=new Set<string>();
  const assignments=base.assignments.map(task=>{
    const matches=source.answers.filter(a=>a.task===task.id);
    if(!matches.length)return task;
    if(!task.classPractice || task.mode!=="workflow")throw changed();
    const cases=task.classPractice.cases.map(sample=>{
      const answer=matches.find(a=>a.sample===sample.id);
      if(!answer)return sample;
      const key=JSON.stringify([task.id,sample.id]);
      if(restored.has(key) || task.workflowTemplateId!==answer.template || !sameInput(sample.input,answer.input))throw changed();
      restored.add(key);
      return {...sample,expected:answer.expected};
    });
    return {...task,classPractice:{...task.classPractice,cases}};
  });
  if(restored.size!==source.answers.length)throw changed();
  return {...base,
    assignments:held ? [...assignments,...held.assignments].sort((a,b)=>a.order-b.order) : assignments,
    assignmentDependencies:[...base.assignmentDependencies,...held?.assignmentDependencies??[]],
    assignmentOutcomeCompositions:[...base.assignmentOutcomeCompositions,...held?.assignmentOutcomeCompositions??[]],
  };
}
