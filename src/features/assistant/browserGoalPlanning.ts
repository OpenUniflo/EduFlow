import { applicationServices } from "@/app/services/applicationServices";
import { globalKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import { goalLanguagePrompt, validateGoalLanguageResolution } from "@/features/course/goal/goalLanguage";
import { computePrerequisiteClosure, matchCoursesToGoal, noMatchGoalPlan, resolveGoalToKnowledge, type GoalPlan } from "@/features/course/goal/goalPlanning";
import { browserStructuredGeneration } from "./browserStructuredGeneration";

export function buildBrowserGoalPlan(goalText: string, candidateKnowledgeIds: string[]): GoalPlan {
  const graph = applicationServices.knowledgeRepository.getVisibleGraph(globalKnowledgeAccess);
  const resolution = resolveGoalToKnowledge({ goalText, visibleNodes: graph.nodes, suggestedKnowledgeIds: candidateKnowledgeIds });
  if (resolution.status !== "ready") return noMatchGoalPlan(goalText, resolution.reason ?? "当前已发布知识尚未覆盖这个目标。");
  const { prerequisiteKnowledgeIds, cycleDetected } = computePrerequisiteClosure(candidateKnowledgeIds, graph.edges);
  const byId = new Map(graph.nodes.filter(node => node.status === "active").map(node => [node.id, node]));
  const prerequisiteKnowledge = prerequisiteKnowledgeIds.flatMap(id => {
    const node = byId.get(id);
    return node ? [{ id, title: node.title, description: node.description }] : [];
  });
  const courses = applicationServices.courseRepository.listCourseRuntimes().flatMap(({ course, curriculumCoverages }) =>
    course.lifecycle === "published" && course.courseType !== "personal" ? [{
      id: course.id, title: course.title, lifecycle: course.lifecycle, courseType: "standard" as const,
      coveredKnowledgeIds: curriculumCoverages.map(coverage => coverage.nodeId),
    }] : []);
  return {
    resolution, prerequisiteKnowledge, prerequisiteCycleDetected: cycleDetected,
    matches: matchCoursesToGoal({ targetKnowledgeIds: candidateKnowledgeIds, prerequisiteKnowledgeIds, courses }),
  };
}

export async function resolveBrowserGoal(accountId: string, goalText: string, signal: AbortSignal, clarification?: { goal: string; question: string }) {
  const graph = applicationServices.knowledgeRepository.getVisibleGraph(globalKnowledgeAccess);
  const catalog = graph.nodes.filter(node => node.status === "active").map(node => ({
    id: node.id, title: node.title, tags: node.tags?.slice(0, 4), description: node.description.slice(0, 75),
  }));
  const result = await browserStructuredGeneration(accountId, signal).generateJson({
    stage: "goal-resolution", promptVersion: "goal-resolution-v4", schemaVersion: "3", maxTokens: 1200, temperature: 0,
    system: goalLanguagePrompt,
    user: JSON.stringify({
      goalText, goalTextRole: clarification ? "answer_to_latest_clarification" : "initial_goal",
      ...(clarification ? { conversationContext: [{ role: "user", content: clarification.goal }, { role: "assistant", content: clarification.question }] } : {}),
      visibleKnowledgeCatalog: catalog,
    }),
  });
  return validateGoalLanguageResolution(result.value, new Set(catalog.map(node => node.id)));
}
