import type { PracticeTask } from "@/features/course/classroom/model";

export const samplePracticeTask: PracticeTask = {
  id: "sample-practice", courseId: "sample-course", courseTitle: "示例课 · 数据观察与表达",
  title: "用一句话说明样本范围",
  mode: "instruction",
  description: "示例二班共有 32 名同学，其中 24 人回答了问卷，18 人选择步行上学。",
  requirements: ["说明你能从问卷中得出什么结论，以及它适用于哪些人。"],
  expectedOutput: "一条包含数据与样本范围的结论。",
  acceptanceCriteria: ["区分参与调查的同学和全班同学。"],
  workflowTemplateId: "", knowledge: [], materials: [], prerequisites: [], cases: [], minimumRuns: 0
};
