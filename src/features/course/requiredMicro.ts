import {selectCourseLearnPath} from "@/shared/learning/courseLearnPaths";
import type { MicroLearningRepository } from "@/features/learning/micro/microLearning";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";

type Reader=Pick<MicroLearningRepository,"getPathProgress"|"listPathsForKnowledge">;

function selectAsset(reader:Reader,courseId:string,nodeId:string,pathId?:string) {
  return selectCourseLearnPath(reader.listPathsForKnowledge(nodeId,{mode:"learn"}),courseId,
    id=>reader.getPathProgress(id)?.status==="completed",pathId);
}

export function pendingLearnPath(reader:Reader,courseId:string,nodeId:string) {
  return selectAsset(reader,courseId,nodeId).pending;
}

export function courseMicroAsset(reader:MicroLearningRepository,courseId:string,nodeId:string,pathId?:string) {
  if(coursePreviewEnabled) return selectAsset(reader,courseId,nodeId,pathId).asset;
  const path=reader.getPath(nodeId,{courseId,mode:"learn",pathId});
  return path ? {pathId:path.id,title:path.title,estimatedMinutes:path.estimatedMinutes,pendingRequired:false} : undefined;
}
