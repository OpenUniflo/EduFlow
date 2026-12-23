import type {AssignmentDependency,AssignmentCoverage,CourseAssignment} from "../types";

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

export function linkAssignment(coverages: AssignmentCoverage[], task: CourseAssignment, nodeId: string, id: string): AssignmentCoverage[] {
  if (!nodeId || task.pointPlacement || coverages.some(row => row.assignmentId === task.id && row.nodeId === nodeId)) return coverages;
  return [...coverages, {id, assignmentId: task.id, nodeId, role: "assess", required: true}];
}

export function affectedTasks(assignments: CourseAssignment[], dependencies: AssignmentDependency[], detached: Set<string>) {
  return assignments.filter(task=>!detached.has(task.id) && (
    task.outputContract?.references.some(link=>detached.has(link.taskId) || link.alternatives?.some(c=>detached.has(c.taskId))) ||
    dependencies.some(edge=>edge.targetAssignmentId===task.id && detached.has(edge.sourceAssignmentId))));
}

export function planAssignmentUnlink(assignments: CourseAssignment[], coverages: AssignmentCoverage[],
    dependencies: AssignmentDependency[], taskId: string, nodeId: string) {
  const task=assignments.find(row=>row.id===taskId);
  const remaining=coverages.filter(row=>row.nodeId!==nodeId || row.assignmentId!==taskId);
  if (!task || (task.pointPlacement?.nodeId!==nodeId && remaining.length===coverages.length)) return;
  const stillLinked=remaining.some(row=>row.assignmentId===taskId);
  const consumers=stillLinked ? [] : affectedTasks(assignments, dependencies, new Set([taskId]));
  return {
    assignments: assignments.map(row=>row===task && row.pointPlacement?.nodeId===nodeId ? {...row,pointPlacement:undefined} : row),
    coverages: remaining,
    message: [
      "解除「"+task.title+"」与当前学习点的关联？",
      stillLinked ? "其他学习点仍使用此任务。" : "任务将转为未安排的草稿。",
      ...consumers.map(row=>"请在发布前核对「"+row.title+"」的前置任务或输出引用。"),
      "已发布版本和历史提交保留。"
    ].join("\n")
  };
}
