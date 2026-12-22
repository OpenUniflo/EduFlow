import type {AssignmentCoverage,CourseAssignment} from "../types";

/** Editing from either studio updates the same task and current placement.
 * Only a control that edits a field may remove its existing value. */
export function applyAssignmentEdit(assignments:CourseAssignment[],coverages:AssignmentCoverage[],
  patch:CourseAssignment,coverage:AssignmentCoverage,editing:boolean,editsContract:boolean) {
  const current=assignments.find(task=>task.id===patch.id);
  if(editing!==!!current || patch.id!==coverage.assignmentId || (current && current.courseId!==patch.courseId))
    throw Error("任务已变化，请重新打开课程。");
  const matching=(row:AssignmentCoverage)=>row.assignmentId===patch.id && row.nodeId===coverage.nodeId;
  const affected=coverages.filter(matching);
  if(affected.length>1 || (current && !current.pointPlacement && !affected.length) ||
    (current?.pointPlacement && current.pointPlacement.nodeId!==coverage.nodeId) ||
    (patch.pointPlacement && (patch.pointPlacement.nodeId!==coverage.nodeId ||
      coverages.some(row=>row.assignmentId===patch.id && !matching(row)))))
    throw Error("任务所在学习点已变化，请先核对关联。");
  const next={...current,...patch,
    pointPlacement:patch.pointPlacement,
    classPractice:patch.classPractice,workflowTemplateId:patch.workflowTemplateId,
    outputContract:editsContract ? patch.outputContract : current?.outputContract,
    completionCriterion:editsContract ? patch.completionCriterion : current?.completionCriterion,
  };
  return {
    assignments:current ? assignments.map(a=>a===current ? next : a) : [...assignments,next],
    coverages:patch.pointPlacement ? coverages.filter(c=>!matching(c)) :
      affected.length ? coverages.map(c=>matching(c) ? {...c,role:coverage.role,required:coverage.required} : c) :
      [...coverages,coverage],
  };
}
