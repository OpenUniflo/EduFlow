import type { MicroLearningPath } from "@/features/learning/micro/microLearning";
import { replaceCourseMicro } from "./microEdits";
import type { CourseAuthoringDraftState } from "./courseAuthoringDraft";

// Allocate fresh IDs once per copy, before applying the teacher's selection.
// Retrying the save must not change the identity of retained steps.
export function prepareCopyPaths(paths: MicroLearningPath[], source: string, course: string, copy: string) {
  let index=0;
  return paths.map(path=>{
    if (path.knowledgeId!==source || path.scope!=="global" || path.courseId || path.classEdition ||
        path.mode!=="learn" || path.status!=="published" || !path.revision)
      throw Error("微学习来源已变化，请重新核对原点。");
    const local=replaceCourseMicro(path,prefix=>prefix+"-"+copy+"-"+index++);
    return {...local,knowledgeId:copy,scope:"course" as const,courseId:course,referenceCourseIds:undefined};
  });
}

export function selectCopySteps(paths: MicroLearningPath[], omitted: ReadonlySet<string>) {
  return paths.flatMap(path=>{
    const units=path.units.map(unit=>({...unit,steps:unit.steps.filter(step=>!omitted.has(step.id))}))
      .filter(unit=>unit.steps.length).map((unit,position)=>({...unit,position}));
    if (!units.length) return [];
    if (!units.some(unit=>unit.required)) throw Error("每条保留的微学习路径至少需要一个必修单元。可取消整条路径。");
    if (units.some(unit=>unit.steps.some(step=>step.transition)))
      throw Error("班级微学习暂不支持步骤跳转，请移除带跳转的步骤。");
    return [{...path,units}];
  });
}

export function attachCopyPaths(state:CourseAuthoringDraftState, copy:string, paths:MicroLearningPath[]) {
  if (!paths.length) return state;
  const existing=state.microPaths ?? [];
  if (!state.addedKnowledgeCandidates.some(item=>item.id===copy && item.copiedFrom) ||
      paths.some(path=>path.knowledgeId!==copy || path.scope!=="course" || path.courseId!==state.courseId ||
        path.status!=="draft" || path.revision!==undefined || existing.some(p=>p.id===path.id)))
    throw Error("副本位置或微学习已变化，请重新打开课程。");
  if ([...existing,...paths].filter(p=>p.knowledgeId===copy && p.required && p.mode==="learn" && p.status!=="archived").length>1)
    throw Error("本课已有必修微学习。请保留一条必修路径后再保存。");
  return {...state,microPathsEdited:true,microPaths:[...existing,...paths]};
}
