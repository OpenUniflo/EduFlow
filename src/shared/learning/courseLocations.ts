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

export function directoryPointPath(coursePath:string,point:string,place?:Partial<ChapterLocation>,edition?:string){
  return coursePath+"?"+new URLSearchParams({point,...(place?.chapterId?locationParams({...place,chapterId:place.chapterId}):{}),
    ...(edition?{edition}:{})});
}

export function courseEditionLabel(revision?:string){
  if(!revision)return "";
  return /^(?:v)?\d+(?:\.\d+)*$/.test(revision)?"第 "+revision.replace(/^v/,"")+" 版":"获授权版本";
}

export type PracticeLocation=ChapterLocation & {
  pointId:string;
  chapterNumber:number;
  chapterTitle?:string;
  lessonTitle?:string;
};

export type PracticeLinkScope=
  | {courseId:string;edition?:string;taskId?:string;attemptId?:string;resultId?:string}
  | {deliveryId:string;taskId?:string;receiptId?:string};

export function positionLinks(places:readonly PracticeLocation[]|undefined,target:PracticeLinkScope){
  if(!places?.length)return [];
  const scope="deliveryId" in target?"/classwork/"+encodeURIComponent(target.deliveryId)+"/course":
    "/courses/"+encodeURIComponent(target.courseId);
  const labels=places.map(place=>["第 "+place.chapterNumber+" 章",place.chapterTitle,place.lessonTitle].filter(Boolean).join(" · "));
  const frequency=new Map<string,number>();
  for(const label of labels)frequency.set(label,(frequency.get(label)??0)+1);
  const index=new Map<string,number>();
  return places.map((place,i)=>{
    const label=labels[i];
    index.set(label,(index.get(label)??0)+1);
    const extra=new URLSearchParams();
    if(target.taskId){
      extra.set("station","assignment:"+target.taskId);
      if("attemptId" in target && target.attemptId)extra.set("attemptId",target.attemptId);
      if("resultId" in target && target.resultId)extra.set("resultId",target.resultId);
      if("receiptId" in target && target.receiptId)extra.set("receiptId",target.receiptId);
    }
    const path=directoryPointPath(scope,place.pointId,place,"edition" in target?target.edition:undefined);
    return {coursePosition:true as const,label:(frequency.get(label)??0)>1?label+" · 第 "+index.get(label)+" 处":label,
      to:path+(extra.size?"&"+extra:"")};
  });
}

/** Presentation addresses are requests, checked against the authorized edition on read. */
export type PracticeOrigin={edition:string;point:string;chapter:string;lesson?:string;position?:string};

export function practiceOrigin(params:URLSearchParams):PracticeOrigin|undefined {
  const keys=["edition","point","chapter","lesson","position"] as const;
  if(!keys.some(key=>params.has(key)))return;
  const read=(key:string)=>params.getAll(key).length===1?params.get(key)!:"";
  return {edition:read("edition"),point:read("point"),chapter:read("chapter"),
    ...(params.has("lesson")?{lesson:read("lesson")} : {}),...(params.has("position")?{position:read("position")} : {})};
}

export function matchesOrigin(place:ChapterLocation & {pointId:string},origin:PracticeOrigin){
  return origin.chapter===place.chapterId && origin.lesson===place.lessonId &&
    origin.position===place.positionId && origin.point===place.pointId;
}
