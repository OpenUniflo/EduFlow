import {createHash} from "node:crypto";
import type {MicroLearningPath} from "../../src/features/learning/micro/microLearning.js";
import {validateNativeMicroInteraction} from "../../src/shared/learning/nativeMicroInteraction.js";
import {stableJson} from "../../src/features/course/classroom/assessment.js";
import {ApiError} from "./http.js";

/** The learner map carries references only. The database loads the content
 * from the locked draft in the same transaction as the issued position. */
export function classMicroPublication(courseId:string,paths:MicroLearningPath[]) {
  const required=new Set<string>();
  const ids=new Set<string>();
  const invalid=()=>new ApiError(422,"invalid_class_micro","请核对本课小练习的学习点、必修路径、单元和步骤。");
  return paths.map(path=>{
    if(path.courseId!==courseId || path.scope!=="course" || path.mode!=="learn" ||
      !path.title?.trim() || !path.id || ids.has(path.id) || !Number.isSafeInteger(path.estimatedMinutes) ||
      path.estimatedMinutes<1 || !Array.isArray(path.units) || !path.units.some(u=>u.required) ||
      (path.required && required.has(path.knowledgeId)))throw invalid();
    ids.add(path.id);
    if(path.required)required.add(path.knowledgeId);
    const positions=new Set<number>();
    for(const unit of path.units) {
      if(!unit.title?.trim() || !Number.isSafeInteger(unit.position) || unit.position<0 || positions.has(unit.position) ||
        !Number.isSafeInteger(unit.estimatedMinutes) || unit.estimatedMinutes<1 ||
        !Array.isArray(unit.steps) || !unit.steps.length)throw invalid();
      positions.add(unit.position);
      for(const step of unit.steps) {
        const interaction=step.interaction;
        if(!step.title?.trim() || !step.body?.trim() || step.transition ||
          (step.kind==="interaction" && !interaction) ||
          (interaction && (interaction.type==="h5p" ? !interaction.contentRef?.trim() :
            validateNativeMicroInteraction(interaction).length)))throw invalid();
      }
    }
    const id="cm-"+createHash("sha256").update(stableJson(path)).digest("hex");
    return {id,draftId:path.id,pointId:path.knowledgeId,revision:1,required:path.required};
  });
}
