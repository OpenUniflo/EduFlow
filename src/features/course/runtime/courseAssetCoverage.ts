import type { CourseRuntimeData } from "./courseRuntime";

export type CourseKnowledgeAssetCoverage = {
  totalKnowledgeCount: number;
  coveredKnowledgeCount: number;
  missingKnowledgeCount: number;
  coveredKnowledgeNodeIds: string[];
  missingKnowledgeNodeIds: string[];
};

export type CourseAssetCoverageIssue = {
  code:"missing-activity"|"missing-assignment-coverage";
  severity: "warning" | "information";
  message: string;
};

export type CourseAssetCoverageAudit = {
  courseId: string;
  knowledgeCount: number;
  assignments: CourseKnowledgeAssetCoverage;
  materials: CourseKnowledgeAssetCoverage;
  micro: {
    status: "available" | "unavailable";
    coveredKnowledgeCount: number | null;
    missingKnowledgeCount: number | null;
    coveredKnowledgeNodeIds: string[];
    missingKnowledgeNodeIds: string[];
    reason: string;
  };
  actionability: {
    actionableKnowledgeCount: number | null;
    actionableKnowledgeNodeIds: string[];
    noExecutableActivities: boolean;
  };
  practice: {
    emphasized: boolean;
    assignmentCoverageGap: boolean;
  };
  chapterOutcomes: {
    totalChapterCount: number;
    coveredChapterCount: number;
    missingChapterCount: number;
    missingChapterIds: string[];
  };
  finalProjects: {
    count: number;
  };
  issues: CourseAssetCoverageIssue[];
};

export function courseAssetCoverageLabel(audit: CourseAssetCoverageAudit) {
  if (audit.actionability.actionableKnowledgeCount===null) return "学习内容待核对";
  return audit.issues.some((issue) => issue.severity === "warning")
    ? "学习资产待补充"
    : "已配置学习资产";
}

function knowledgeCoverage(courseKnowledgeNodeIds: readonly string[], coveredNodeIds: ReadonlySet<string>): CourseKnowledgeAssetCoverage {
  const coveredKnowledgeNodeIds = courseKnowledgeNodeIds.filter((nodeId) => coveredNodeIds.has(nodeId));
  const missingKnowledgeNodeIds = courseKnowledgeNodeIds.filter((nodeId) => !coveredNodeIds.has(nodeId));
  return {
    totalKnowledgeCount: courseKnowledgeNodeIds.length,
    coveredKnowledgeCount: coveredKnowledgeNodeIds.length,
    missingKnowledgeCount: missingKnowledgeNodeIds.length,
    coveredKnowledgeNodeIds,
    missingKnowledgeNodeIds
  };
}

export function auditCourseAssetCoverage(runtime: CourseRuntimeData, options: { microKnowledgeIds?: readonly string[]; practiceEmphasis?: boolean } = {}): CourseAssetCoverageAudit {
  const courseKnowledgeNodeIds = Array.from(new Set(runtime.curriculumCoverages.map((coverage) => coverage.nodeId))).sort();
  const assignments = knowledgeCoverage(courseKnowledgeNodeIds, new Set([...runtime.assignmentCoverages.map(coverage=>coverage.nodeId),...runtime.assignments.flatMap(a=>a.pointPlacement?[a.pointPlacement.nodeId]:[])]));
  const materials = knowledgeCoverage(courseKnowledgeNodeIds, new Set(runtime.materialKnowledgeCoverages.map((coverage) => coverage.nodeId)));
  const micro = options.microKnowledgeIds ? knowledgeCoverage(courseKnowledgeNodeIds, new Set(options.microKnowledgeIds)) : null;
  const bodies = new Set(runtime.editionMap?.chapters.flatMap(ch=>ch.nodes.filter(p=>p.content.trim()).map(p=>p.id)));
  const actionableKnowledgeNodeIds = courseKnowledgeNodeIds.filter((nodeId) =>
    bodies.has(nodeId)
    || assignments.coveredKnowledgeNodeIds.includes(nodeId)
    || micro?.coveredKnowledgeNodeIds.includes(nodeId)
  );
  const known = !!micro || courseKnowledgeNodeIds.length===actionableKnowledgeNodeIds.length;
  const outcomeChapterIds = new Set(runtime.chapterOutcomes.map((outcome) => outcome.chapterId));
  const missingChapterIds = runtime.chapters.map((chapter) => chapter.id).filter((chapterId) => !outcomeChapterIds.has(chapterId)).sort();
  const issues: CourseAssetCoverageIssue[] = [];

  if (known && actionableKnowledgeNodeIds.length<courseKnowledgeNodeIds.length)
    issues.push({code:"missing-activity",severity:"warning",message:"请为缺少内容的学习点补充正文、小练习或实践。"});
  if (options.practiceEmphasis && assignments.missingKnowledgeCount)
    issues.push({code:"missing-assignment-coverage",severity:"information",message:"部分学习点未安排实践。"});

  return {
    courseId: runtime.course.id,
    knowledgeCount: courseKnowledgeNodeIds.length,
    assignments,
    materials,
    micro: micro ? {
      status: "available",
      coveredKnowledgeCount: micro.coveredKnowledgeCount,
      missingKnowledgeCount: micro.missingKnowledgeCount,
      coveredKnowledgeNodeIds: micro.coveredKnowledgeNodeIds,
      missingKnowledgeNodeIds: micro.missingKnowledgeNodeIds,
      reason: "Micro coverage was supplied by the Micro runtime boundary"
    } : {
      status: "unavailable",
      coveredKnowledgeCount: null,
      missingKnowledgeCount: null,
      coveredKnowledgeNodeIds: [],
      missingKnowledgeNodeIds: [],
      reason: "CourseRuntimeData has no Micro ownership or coverage relation"
    },
    actionability: {
      actionableKnowledgeCount: known ? actionableKnowledgeNodeIds.length : null,
      actionableKnowledgeNodeIds,
      noExecutableActivities: Boolean(micro && !actionableKnowledgeNodeIds.length)
    },
    practice: {
      emphasized: Boolean(options.practiceEmphasis),
      assignmentCoverageGap: Boolean(options.practiceEmphasis && assignments.missingKnowledgeCount)
    },
    chapterOutcomes: {
      totalChapterCount: runtime.chapters.length,
      coveredChapterCount: runtime.chapters.length - missingChapterIds.length,
      missingChapterCount: missingChapterIds.length,
      missingChapterIds
    },
    finalProjects: {
      count: runtime.finalProjects.length
    },
    issues
  };
}
