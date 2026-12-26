import {courseFrontier,courseStatus,waitLabel,type CourseWait} from "../../../shared/learning/courseFrontier.js";
import type { WindingStepInput } from "../immersive/courseTreeLayout";
import type { ClassCourseMap } from "./courseMap";

export type CourseStop = WindingStepInput & { nodeId: string; taskId?: string };

export function orderedCoverage(map: ClassCourseMap) {
  const seen = new Set<string>();
  const sequence = map.chapters.flatMap((chapter, index) =>
    chapter.nodes.flatMap((node) => {
      if (seen.has(node.id)) return [];
      seen.add(node.id);
      return [
        {
          node,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          chapterNumber: index + 1,
        },
      ];
    }),
  );
  const last = new Map(
    sequence.flatMap(({ node }) =>
      node.tasks.map((t) => [t.id, node.id] as const),
    ),
  );
  return { sequence, last };
}

// The tree and the trail share this model. Tasks are actions inside a
// point, including when inspecting a draft or opening an old task bookmark.
export function courseStops(
  map: ClassCourseMap,
  learned: ReadonlySet<string>,
  role: "design" | "preview" | "learner",
  taskStates?: ReadonlyMap<string, string>,
  learning?: ReadonlySet<string>,
  _legacyPointsOnly = true,
  optional?: ReadonlySet<string>,
  waits?: Readonly<Record<string,CourseWait>>,
) {
  const {sequence}=orderedCoverage(map);
  const points=sequence.map(({node})=>{
    const required=node.tasks.filter(task=>task.required);
    const missing=!waits && role!=="design" && taskStates && required.length>0 &&
      !node.readingRequired && !node.requiredBaseMicro && !map.courseMicro?.some(p=>p.pointId===node.id) &&
      required.every(task=>!taskStates.has(task.id));
    const wait:CourseWait|undefined=waits?.[node.id]??(missing?"issue":undefined);
    return {id:node.id,complete:learned.has(node.id),optional:optional?.has(node.id),inProgress:learning?.has(node.id),wait};
  });
  const frontier=courseFrontier(points);
  const steps=sequence.map(({node,...chapter},i):CourseStop=>{
    const {complete,optional,wait}=points[i];
    const current=role!=="design" && frontier.current?.id===node.id;
    return {...chapter,id:node.id,nodeId:node.id,title:node.title,kind:"micro",learned:complete,
      status:complete?"done":current?"current":wait?"locked":"ready",
      stateLabel:role==="design"?"学习点":optional?"选学":complete?"已完成":wait?waitLabel[wait]:
        learning?.has(node.id)?"学习中":"未开始",
      meta:node.materials.length?node.materials.length+" 份材料":undefined};
  });
  const current=steps.find(s=>s.status==="current");
  return {steps,current,waiting:frontier.waiting,courseStatus:courseStatus(frontier)};
}
