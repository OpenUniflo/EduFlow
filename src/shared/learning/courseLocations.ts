/** Only an authorized course edition may supply these locations. A chapter
 * alone is sufficient on an older map without issued lesson references. */
export type ChapterLocation={chapterId:string;lessonId?:string;positionId?:string};
type Order={
  lessons:readonly {id:string;courseId?:string;chapterId:string;title?:string;order:number}[];
  curriculumCoverages:readonly {id:string;courseId?:string;lessonId:string;nodeId:string;order:number}[];
};

export function curriculumLocations(order:Order){
  const lessons=new Map(order.lessons.map(l=>[l.id,l]));
  return order.curriculumCoverages.flatMap(row=>{
    const lesson=lessons.get(row.lessonId);
    if(!lesson || row.courseId && lesson.courseId && row.courseId!==lesson.courseId)return [];
    return [{pointId:row.nodeId,chapterId:lesson.chapterId,lessonId:lesson.id,lessonTitle:lesson.title,
      positionId:row.id,lessonOrder:lesson.order,positionOrder:row.order}];
  }).sort((a,b)=>a.lessonOrder-b.lessonOrder || a.positionOrder-b.positionOrder ||
    a.pointId.localeCompare(b.pointId));
}

export function locationParams(place:ChapterLocation){
  return {chapter:place.chapterId,...(place.lessonId?{lesson:place.lessonId}:{}),
    ...(place.positionId?{position:place.positionId}:{})};
}

export function matchesLocation(place:ChapterLocation,request:Partial<ChapterLocation>){
  return (request.chapterId===undefined || place.chapterId===request.chapterId) &&
    (request.lessonId===undefined || place.lessonId===request.lessonId) &&
    (request.positionId===undefined || place.positionId===request.positionId);
}
