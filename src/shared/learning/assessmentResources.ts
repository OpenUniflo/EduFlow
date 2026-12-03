export type AssessmentWork = {
  assignmentId: string;
  title: string;
  rubric: string;
  position: number;
};

export type CriterionResourceCoverage = {
  learning: boolean;
  independentCheck: boolean;
  work?: AssessmentWork[];
};

export function assessmentWork(coverage?: CriterionResourceCoverage): AssessmentWork[] {
  return coverage?.work ?? [];
}

export function hasAssessment(coverage?: CriterionResourceCoverage): boolean {
  return Boolean(coverage?.independentCheck || assessmentWork(coverage).length);
}
