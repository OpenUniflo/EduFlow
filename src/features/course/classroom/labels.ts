/** UI names only. Historical receipts and stored course text stay untouched. */
export const pointLabel="学习点";
export const practiceLabel="实践任务";

export function classroomSubmissionLabel(task:import("./model").PracticeSettings) {
  return task.submissionMode==="runs"
    ? `提交已保存的工作流和运行证明。每个案例至少运行一次，同一版本共需至少 ${Math.max(task.minimumRuns,task.cases.length)} 次。运行结果留在本机。`
    : "仅提交已保存的工作流，练习可选";
}
