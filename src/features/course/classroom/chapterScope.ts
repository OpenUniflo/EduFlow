import {filterTeachingOrder,visiblePracticeLinks,type ClassCourseMap} from "./courseMap.js";

/** One explicit scope per draft revision. Omitted means the original full
 * course. With a selection, new chapters stay private until explicitly added. */
export function chapterScope(map:ClassCourseMap,open:readonly string[]|undefined) {
  const ids=new Set(open??map.chapters.map(c=>c.id));
  const chapters=map.chapters.filter(c=>ids.has(c.id));
  const nodes=chapters.flatMap(c=>c.nodes);
  const visible=new Set(nodes.map(n=>n.id));
  const tasks=new Set(nodes.flatMap(n=>n.tasks.map(t=>t.id)));
  const blocked=new Set<string>();
  for(const edge of map.relations??[]) {
    if(edge.strength!=="soft" && visible.has(edge.target) && !visible.has(edge.source))
      blocked.add(edge.target);
  }
  for(const chapter of map.chapters) for(const node of chapter.nodes) {
    if(visible.has(node.id))continue;
    for(const task of node.tasks) if(tasks.has(task.id))blocked.add(node.id);
  }
  const valid=chapters.length>0 && !blocked.size && ids.size===chapters.length &&
    (!open || ids.size===open.length);
  if(!open) return {map,tasks,valid};
  const order=map.teaching && filterTeachingOrder(map.teaching,tasks);
  const lessons=order?.lessons.filter(l=>ids.has(l.chapterId))??[];
  const available=new Set(lessons.map(l=>l.id));
  const scoped:ClassCourseMap={title:map.title,goal:map.goal,
    chapters:chapters.map(ch=>({...ch,nodes:ch.nodes.map(n=>visiblePracticeLinks(n,tasks))})),
    relations:map.relations?.filter(e=>visible.has(e.source) && visible.has(e.target)),
    ...(order ? {teaching:{...order,lessons,
      curriculumCoverages:order.curriculumCoverages.filter(c=>available.has(c.lessonId) && visible.has(c.nodeId)),
      curriculumSequences:order.curriculumSequences.filter(c=>available.has(c.sourceLessonId) && available.has(c.targetLessonId)),
      assignmentCoverages:order.assignmentCoverages.filter(c=>visible.has(c.nodeId)),
    }} : {}),
  };
  return {map:scoped,tasks,valid};
}
