import type { MicroLearningRepository } from "@/features/learning/micro/microLearning";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";

type Reader=Pick<MicroLearningRepository,"getPathProgress"|"listPathsForKnowledge">;

export function pendingLearnPath(reader:Reader,courseId:string,nodeId:string) {
  const paths=reader.listPathsForKnowledge(nodeId,{mode:"learn"})
    .filter(p=>p.status==="published" && p.required && (p.courseId===courseId ||
      p.referenceCourseIds?.includes(courseId) || (!p.courseId && p.scope==="global")));
  return paths.sort((a,b)=>Number(!!a.courseId)-Number(!!b.courseId) || a.id.localeCompare(b.id))
    .find(p=>reader.getPathProgress(p.id)?.status!=="completed");
}

export function courseMicroAsset(reader:MicroLearningRepository,courseId:string,nodeId:string,pathId?:string) {
  const pending=coursePreviewEnabled && pendingLearnPath(reader,courseId,nodeId);
  const path=pending || reader.getPath(nodeId,{courseId,mode:"learn",pathId});
  return path ? {pathId:path.id,title:path.title,estimatedMinutes:path.estimatedMinutes,pendingRequired:!!pending} : undefined;
}
