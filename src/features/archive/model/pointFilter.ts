import type { ClassMapPoint } from "../../course/learningPoints/classMap";
import type { ArchiveModel } from "./atlasModel";
import type { ClassroomCourseCount } from "./classroomCourses";

/** Only intersect the graph the viewer already received. A course count or
 * draft row cannot add a private node, title, edge or new graph position. */
export function filterPointIds(model:ArchiveModel, filter:string, points:readonly ClassMapPoint[],
  counts:readonly ClassroomCourseCount[]) {
  const ids = new Set<string>();
  if(filter==="global") {
    for(const n of model.nodes) if(n.scope==="global") ids.add(n.id);
  } else if(filter==="authored" || filter==="class") {
    for(const p of points) if(filter==="authored" ? p.authored : !!p.classId) ids.add(p.id);
    if(filter==="class") for(const c of counts) for(const id of c.points?.references??[]) ids.add(id);
  } else {
    const course=model.courses.find(c=>"course:"+c.id===filter);
    const grant=course?.classroom;
    if(grant) {
      const same=(row:{classId:string|null;courseId:string;revision:number})=>
        row.classId===grant.classId && row.courseId===grant.courseId && row.revision===grant.revision;
      for(const p of points) if(same(p) && !p.draft) ids.add(p.id);
      for(const id of counts.find(same)?.points?.references??[]) ids.add(id);
    } else for(const id of course?.coveredKnowledgeIds??[]) ids.add(id);
  }
  for(const id of ids) if(!model.nodeById.has(id)) ids.delete(id);
  return ids;
}
