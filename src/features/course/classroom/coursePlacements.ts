import {curriculumLocations,type ChapterLocation} from "../../../shared/learning/courseLocations.js";
import type {ClassCourseMap,CourseMapNode} from "./courseMap.js";

export type CoursePlacement=ChapterLocation & {
  node:CourseMapNode;chapter:ClassCourseMap["chapters"][number];chapterTitle:string;
  chapterNumber:number;lessonTitle?:string;viewId:string;
};

/** Intersect issued lesson references with the visible chapter and point.
 * A view id disambiguates cards on screen, never URLs, facts or relations. */
export function coursePlacements(map:ClassCourseMap) {
  const order=map.teaching;
  const positions=order && Array.isArray(order.lessons) && Array.isArray(order.curriculumCoverages)?curriculumLocations(order):[];
  const byPoint=new Map<string,typeof positions>();
  for(const position of positions){
    const rows=byPoint.get(position.pointId)??[];
    rows.push(position);
    byPoint.set(position.pointId,rows);
  }
  const ids=new Set(map.chapters.flatMap(ch=>ch.nodes.map(node=>node.id)));
  const visible=new Set<string>();
  const result:CoursePlacement[]=[];
  for(const [index,chapter] of map.chapters.entries()){
    for(const node of chapter.nodes){
      const matches=byPoint.get(node.id)?.filter(row=>row.chapterId===chapter.id);
      for(const place of matches?.length?matches:[undefined]){
        let viewId=node.id;
        if(visible.has(node.id)){
          viewId=JSON.stringify([node.id,chapter.id,place?.lessonId,place?.positionId]);
          while(ids.has(viewId))viewId="_"+viewId;
          ids.add(viewId);
        }
        visible.add(node.id);
        result.push({node,chapter,chapterId:chapter.id,chapterTitle:chapter.title,chapterNumber:index+1,viewId,
          ...(place?{lessonId:place.lessonId,lessonTitle:place.lessonTitle,positionId:place.positionId}:{})});
      }
    }
  }
  return result;
}
