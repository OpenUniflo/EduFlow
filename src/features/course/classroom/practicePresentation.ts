import type { TaskExclusion } from "./model";

export const draftPracticeNotice = "一般实践只保存在课程草稿中。班级学生看不到这项任务，也无需提交。";

export function publicationGroups(excluded: TaskExclusion[], generalIds: readonly string[] = []) {
  const general = new Set(generalIds);
  const draftOnly: TaskExclusion[] = [];
  const incomplete: TaskExclusion[] = [];
  for (const item of excluded) {
    // The server checks knowledge coverage before it checks the assignment kind.
    if (item.field === "type" || general.has(item.id)) draftOnly.push(item);
    else incomplete.push(item);
  }
  return { draftOnly, incomplete };
}

// Account and delivery are already scoped by the storage key. A matching graph alone
// cannot identify a result when two works share a template or two cases share inputs.
export function latestCaseAttempts<T extends {
  caseId: string; runId: string; digest: string;
  document: { definition: { workflowId: string } };
  releaseId?:string;
  selfReview?: { releaseId: string; caseId: string; runId: string };
}>(
  history: readonly T[], cases: readonly { id: string }[], releaseId: string,
  work?: { definition: { workflowId: string }; digest: string },
) {
  if (!work) return [];
  return cases.flatMap<T>(({ id }) => history.find(row =>
    row.caseId === id && row.digest === work.digest &&
    row.document.definition.workflowId === work.definition.workflowId &&
    (row.releaseId ? row.releaseId === releaseId :
      row.selfReview?.releaseId === releaseId && row.selfReview.caseId === id && row.selfReview.runId === row.runId)
  ) ?? []);
}
