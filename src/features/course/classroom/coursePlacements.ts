import {curriculumLocations,type ChapterLocation,type PracticeLocation} from "../../../shared/learning/courseLocations.js";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import type {ClassCourseMap,CourseMapNode} from "./courseMap.js";

export type PointAddress=ChapterLocation & {id:string;chapter:string;lesson?:string};
export type PointSection=Partial<ChapterLocation> & Pick<PointAddress,"id"|"chapter"|"lesson"> & {title:string};

export function pointAddresses(runtime:Pick<CourseRuntimeData,"editionMap"|"chapters"|"lessons"|"curriculumCoverages">):PointAddress[] {
  if(runtime.editionMap)return pointSections(runtime.editionMap);
  const chapters=new Map(runtime.chapters.map(ch=>[ch.id,ch.title]));
  return curriculumLocations(runtime).flatMap(({pointId,chapterId,lessonId,lessonTitle,positionId})=>{
    const chapter=chapters.get(chapterId);
    return chapter===undefined?[]:[{id:pointId,chapterId,chapter,lessonId,lesson:lessonTitle,positionId}];
  });
}

export function pointSections(map:ClassCourseMap) {
  return coursePlacements(map).map(({node,chapterId,chapterTitle,lessonId,lessonTitle,positionId})=>({
    id:node.id,title:node.title,chapter:chapterTitle,chapterId,
    ...(lessonId?{lessonId,lesson:lessonTitle}:{}),...(positionId?{positionId}:{})
  }));
}

/** Index a received edition once, then reuse it for all permitted receipts.
 * Neither evaluation coverage nor a task's current placement grants a link. */
export function issuedPositions(map:ClassCourseMap) {
  const byTask=new Map<string,PracticeLocation[]>(),byPoint=new Map<string,PracticeLocation[]>();
  const add=(index:Map<string,PracticeLocation[]>,id:string,place:PracticeLocation)=>{
    const list=index.get(id)??[];
    list.push(place);index.set(id,list);
  };
  for(const {chapterId,chapterNumber,chapterTitle,node,lessonId,lessonTitle,positionId} of coursePlacements(map)){
    const position={chapterId,chapterNumber,chapterTitle,pointId:node.id,lessonId,lessonTitle,positionId};
    add(byPoint,node.id,position);
    for(const task of new Set((node.tasks??[]).map(t=>t.id)))add(byTask,task,position);
  }
  return {byTask,byPoint};
}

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
