/** UI names only. Historical receipts and stored course text stay untouched. */
export const pointLabel="学习点";
export const practiceLabel="实践任务";

export function definitionContext(settings:unknown) {
  if(settings && typeof settings==="object" && "submissionMode" in settings && settings.submissionMode==="results")
    return {submissionMode:"results",submissionRequirement:"请由学生在实践页按案例选择指定结果字段并确认。额外运行只交证明。"};
  return settings && typeof settings==="object" && "submissionMode" in settings && settings.submissionMode==="definition"
    ? {submissionMode:"definition",submissionRequirement:"仅交已保存的定义和固定版本子流程。开始后无需运行，由学生在实践页核对提交。"}
    : {};
}

export function classroomSubmissionLabel(task:import("./model").PracticeSettings) {
  if(task.submissionMode==="results"){
    const cases=task.cases.flatMap(sample=>{
      const fields=task.resultFields?.filter(f=>f.caseId===sample.id)??[];
      return fields.length?[sample.name+" · "+fields.map(f=>f.field+"（"+f.type+"，"+(f.required?"必交":"选交")+"）").join("、")]:[];
    });
    return [task.includeDefinition?"提交工作流定义、固定子流程和选定结果":"仅提交选定结果和版本摘要，不交工作流定义",
      ...cases,task.minimumRuns?"每个指定案例至少运行一次，共至少 "+Math.max(task.cases.length,task.minimumRuns)+" 次，额外运行只交证明":"每个结果案例选一次运行"].join("。")+"。";
  }
  if(task.submissionMode==="definition")
    return "仅提交已保存的工作流定义和固定版本子流程，无需运行。个人连接、运行输入、结果和日志留在本机。";
  return task.submissionMode==="runs"
    ? `提交已保存的工作流和运行证明。每个案例至少运行一次，同一版本共需至少 ${Math.max(task.minimumRuns,task.cases.length)} 次。运行结果留在本机。`
    : "仅提交已保存的工作流，练习可选";
}
