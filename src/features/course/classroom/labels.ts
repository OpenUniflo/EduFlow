/** UI names only. Historical receipts and stored course text stay untouched. */
export const pointLabel="学习点";
export const practiceLabel="实践任务";

export function definitionContext(settings:unknown) {
  return settings && typeof settings==="object" && "submissionMode" in settings && settings.submissionMode==="definition"
    ? {submissionMode:"definition",submissionRequirement:"仅交已保存的定义和固定版本子流程。开始后无需运行，由学生在实践页核对提交。"}
    : {};
}

export function classroomSubmissionLabel(task:import("./model").PracticeSettings) {
  if(task.submissionMode==="definition")
    return "仅提交已保存的工作流定义和固定版本子流程，无需运行。个人连接、运行输入、结果和日志留在本机。";
  return task.submissionMode==="runs"
    ? `提交已保存的工作流和运行证明。每个案例至少运行一次，同一版本共需至少 ${Math.max(task.minimumRuns,task.cases.length)} 次。运行结果留在本机。`
    : "仅提交已保存的工作流，练习可选";
}
