import type {CourseRuntimeData} from "../runtime/courseRuntime";
import type {MaterialKnowledgeCoverage,MaterialSegment} from "../types";

export type IssuedMaterial = {
  id:string;title:string;version?:number;content:string;
  /** Absent only on historical releases with flat text. */
  segments?:MaterialSegment[];
  links?:MaterialKnowledgeCoverage[];
};

/** Preserve the covered segment IDs and only the content authorized at
 * these positions. A shared document can also contain closed chapters. */
export function releaseMaterials(runtime:CourseRuntimeData,ids:readonly string[],versions:Record<string,number>={}):IssuedMaterial[]{
  const covered=new Set(ids);
  const selected=runtime.materialKnowledgeCoverages.filter(link=>covered.has(link.nodeId));
  return runtime.materials.flatMap(material=>{
    const links=selected.filter(link=>link.materialId===material.id);
    if(!links.length)return [];
    const positions=new Set(links.map(link=>link.segmentId));
    const segments=material.segments.filter(s=>positions.has(s.id)).sort((a,b)=>a.order-b.order)
      .map(({id,order,page,title,section,content})=>({id,order,page,title,section,content}));
    const content=segments.flatMap(s=>[s.title,s.content?.lead,...s.content?.paragraphs??[],
      ...s.content?.bullets??[],s.content?.code,s.content?.table?.headers.join(" · "),
      ...s.content?.table?.rows.map(row=>row.join(" · "))??[]]).filter(Boolean).join("\n");
    return [{id:material.id,title:material.title,version:versions[material.id]??1,segments,content,
      links:links.map(({id,materialId,segmentId,nodeId,role})=>({id,materialId,segmentId,nodeId,role}))}];
  });
}

export function materialReferenceIssues(runtime:CourseRuntimeData){
  const points=new Set(runtime.curriculumCoverages.map(link=>link.nodeId));
  const materials=new Map(runtime.materials.map(item=>[item.id,item]));
  return runtime.materialKnowledgeCoverages.flatMap(link=>{
    const item=materials.get(link.materialId);
    return item && item.courseId===runtime.course.id && item.segments.some(s=>s.id===link.segmentId) && points.has(link.nodeId)
      ? [] : ["material:"+link.id];
  });
}
