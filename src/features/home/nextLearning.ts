export type NextLearningSummary = { title: string; minutes?: number };

export function nextLearningLabel(summary: NextLearningSummary | null) {
  if (!summary) return "";
  return `下一步「${summary.title}」${summary.minutes ? ` · 约 ${summary.minutes} 分钟` : ""}`;
}
