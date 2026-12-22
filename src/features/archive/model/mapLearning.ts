import type { MicroLearningRepository } from "../../learning/micro/microLearning";

/** Course and personal references need their own authorized entry context. */
export function mapLearningEntries(id:string, repository:Pick<MicroLearningRepository,"listPathsForKnowledge"|"getPathProgress">) {
  return repository.listPathsForKnowledge(id,{mode:"learn"})
    .filter(path=>path.knowledgeId===id && path.mode==="learn" && path.scope==="global" && !path.courseId &&
      path.status==="published" && path.units.some(unit=>unit.steps.length))
    .sort((a,b)=>Number(b.required)-Number(a.required) || a.id.localeCompare(b.id))
    .map(path=>{
      const status=repository.getPathProgress(path.id)?.status;
      const action=status==="completed" ? "复习" : status==="in_progress" ? "继续学习" : "开始学习";
      return {id:path.id,completed:status==="completed",label:action+" · "+path.title};
    });
}
