
import type { CriterionResourceCoverage } from "./assessmentResources";
import type { CriterionReference } from "./criterionState";

export type PersonalLearningActivity = {
  pathId: string;
  revision: number;
  title: string;
  purpose: "example" | "guided" | "check" | "study";
  alignment?: "knowledge";
};
export type PersonalLearningEvidence = {
  kind: "work" | "check";
  id: string;
  at: string;
  passed: boolean;
  explanation: string;
  source?: {courseId:string;assignmentId:string;attemptId:string;resultVersion:number};
};
export type PersonalLearningCriterion = CriterionReference & {
  nodeId: string;
  title: string;
  blocked: boolean;
  practiceNeedsSupport?:boolean;
  resourceCoverage?: CriterionResourceCoverage;
  activities: PersonalLearningActivity[];
  evidence: PersonalLearningEvidence[];
};
export type PersonalLearningGoal = {
  courseId: string;
  assignmentId?: string;
  title: string;
  criteria: PersonalLearningCriterion[];
};
export type PersonalLearningStep = PersonalLearningCriterion & {
  proof?: PersonalLearningEvidence;
  latest?: PersonalLearningEvidence;
  recommended?: PersonalLearningActivity;
};
export type PersonalLearningPlan = Omit<PersonalLearningGoal, "criteria"> & {
  steps: PersonalLearningStep[];
  current?: PersonalLearningStep;
  reason: string;
  recentReview?: {
    assignmentId: string; attemptId: string; title: string; passed: number; total: number;
    needsRevision: { criterion: string; reason: string }[];
  };
  studyRoute?: Array<{nodeId:string;criterionId:string;version:number;activityId?:string}>;
};

export function planPersonalLearning(goal: PersonalLearningGoal): PersonalLearningPlan {
  const steps = goal.criteria.map((criterion): PersonalLearningStep => {
    const evidence = [...criterion.evidence].sort((left, right) =>
      right.at.localeCompare(left.at) || right.id.localeCompare(left.id));
    const proof = evidence.find((item) => item.passed);
    const latest = evidence[0];
    const purpose = (latest?.passed === false || criterion.practiceNeedsSupport) ? "guided" : "example";
    const recommended = proof || criterion.blocked ? undefined :
      criterion.activities.find((activity) => activity.purpose === purpose)
      ?? criterion.activities.find((activity) => activity.purpose === "check")
      ?? criterion.activities[0];
    return { ...criterion, evidence, proof, latest, recommended };
  });
  const proved = steps.filter((step) => step.proof);
  const remaining = steps.filter((step) => !step.proof);
  const current = remaining.find((step) => !step.blocked && step.recommended)
    ?? remaining.find((step) => !step.blocked);
  return {
    courseId: goal.courseId, assignmentId: goal.assignmentId, title: goal.title,
    steps: [...proved, ...(current ? [current] : []), ...remaining.filter((step) => step !== current)],
    current, reason: personalLearningReason(steps, current),
  };
}

export function personalLearningReason(steps: PersonalLearningStep[], current?: PersonalLearningStep) {
  const newestEvidence = steps.flatMap((step) => step.latest ? [{ step, evidence: step.latest }] : [])
    .sort((left, right) => right.evidence.at.localeCompare(left.evidence.at)
      || Number(right.step === current) - Number(left.step === current))[0];
  const feedback = newestEvidence
    ? `${newestEvidence.evidence.kind === "work" ? "作品评价" : "独立检查"} · ${newestEvidence.step.title} · 判定为${newestEvidence.evidence.passed ? "已证明" : "待补"}。`
    : "";
  const next = current ? `接下来补「${current.title}」。`
    : steps.some(step => !step.proof) ? "其余标准须先满足课程的前置要求。" : "本目标的标准均有证明。";
  const methodReason = current?.practiceNeedsSupport && current.recommended?.purpose === "guided" ? "上次相关练习遇到困难，建议先试引导练习。" : "";
  return feedback + next + methodReason;
}
