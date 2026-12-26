import {editionLinks} from "./practiceLinks.js";
import {emptyCourseAuthoringDraft, type CourseAuthoringDraftState} from "./courseAuthoringDraft.js";
import type {ClassCourseMap, CourseMapRelation} from "../classroom/courseMap.js";
import {referenceBody, type PointReference} from "../learningPoints/reference.js";

/** Only use the author-visible edition. A published point's content is the
 * exact referenceBody written at release, including any course supplement. */
export function editionDraft(courseId:string, map:ClassCourseMap, revision?:string):CourseAuthoringDraftState {
  const state=emptyCourseAuthoringDraft(courseId);
  if(!Array.isArray(map.chapters))throw Error("已发布的课程版本无法核对。");
  const pins=new Map<string,PointReference>();
  const materials=new Map<string,number>();
  const readings=new Map<string,number>();
  for(const point of map.chapters.flatMap(ch=>ch.nodes)){
    const supplement=point.supplement??"";
    const description=!supplement?point.content:point.content===supplement?"":point.content.slice(0,-supplement.length-2);
    const pin={title:point.title,revisionId:point.revisionId??"",description,supplement};
    const previous=pins.get(point.id);
    if(!pin.revisionId || referenceBody(pin)!==point.content ||
      (previous && (previous.revisionId!==pin.revisionId || previous.title!==pin.title ||
        previous.description!==description || previous.supplement!==supplement)))
      throw Error("已发布的学习点来源不完整，请核对原版本。");
    pins.set(point.id,pin);
    if(point.readingRequired)readings.set(point.id,point.minimumReadingSeconds??0);
    for(const m of point.materials??[])if(m.version!==undefined)materials.set(m.id,m.version);
  }
  const practiceLinks=editionLinks(map);
  return {...state,baseRevision:revision,pointReferences:Object.fromEntries(pins),...(practiceLinks.length?{practiceLinks}:{}),
    requiredReadings:[...readings.keys()],readingSeconds:Object.fromEntries(readings),
    materialVersions:Object.fromEntries(materials)};
}

export function editionRelations(map:ClassCourseMap|null|undefined, state:CourseAuthoringDraftState,
  current:readonly CourseMapRelation[]) {
  if(!map)return current.filter(edge=>!state.removedDependencyIds.includes(edge.id));
  const frozen=new Set(map.chapters.flatMap(c=>c.nodes.filter(p=>p.revisionId &&
    state.pointReferences?.[p.id]?.revisionId===p.revisionId).map(p=>p.id)));
  const retained=(e:CourseMapRelation)=>frozen.has(e.source)&&frozen.has(e.target);
  const additions=new Set(state.addedDependencies.map(e=>e.id));
  const edges=[...(map.relations??[]).filter(retained),...current.filter(e=>!retained(e)||additions.has(e.id))];
  return [...new Map(edges.filter(e=>!state.removedDependencyIds.includes(e.id)).map(e=>[e.id,e])).values()];
}
