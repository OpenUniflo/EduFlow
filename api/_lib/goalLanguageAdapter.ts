import type { SupabaseClient } from "@supabase/supabase-js";
import { goalLanguagePrompt, validateGoalLanguageResolution, type GoalLanguageResolution } from "../../src/features/course/goal/goalLanguage.js";
import type { StructuredGenerationClient } from "../../src/features/knowledge/generation/types.js";
import { createJsonGenerationClient } from "./llm.js";
import { dataOrThrow } from "./query.js";

type Row = Record<string, unknown>;

export { parseGoalLanguageResolution, type GoalLanguageResolution } from "../../src/features/course/goal/goalLanguage.js";

export function isGoalLanguageProviderUnavailable(error: unknown) {
  return error instanceof TypeError || (error instanceof Error && /(?:fetch|network|timeout|timed out|ECONN|provider|upstream|socket)/i.test(error.message));
}

/**
 * The model is a language adapter only. One strict structured result decides
 * whether the Goal itself needs clarification and suggests catalog identities;
 * product code then validates every identity deterministically.
 */
export async function resolveGoalLanguage(
  client: SupabaseClient,
  input: { goalText: string; previousGoalText?: string; previousKnowledgeIds?: string[]; refinement?: string; conversationContext?: Array<{ role: string; content: string }> },
  generator: StructuredGenerationClient = createJsonGenerationClient()
): Promise<GoalLanguageResolution> {
  const result = await client.from("knowledge_nodes").select("id,title,description,tags").eq("status", "active").limit(1000);
  const rows = dataOrThrow(result.data as Row[] | null, result.error, "Goal language Knowledge catalog lookup");
  const catalog = rows.map((row) => ({
    id: String(row.id), title: String(row.title), description: String(row.description).slice(0, 600),
    tags: Array.isArray(row.tags) ? row.tags.map(String).slice(0, 12) : []
  }));
  const catalogIds = new Set(catalog.map((item) => item.id));

  // Continue Search changes Course preferences, not the confirmed Goal.
  if (input.refinement && input.previousKnowledgeIds?.length) {
    const previousIds = [...new Set(input.previousKnowledgeIds)];
    const preservedIds = previousIds.filter((id) => catalogIds.has(id));
    if (preservedIds.length !== previousIds.length) throw new Error("Previously validated Goal Knowledge is no longer visible");
    const outcome = input.previousGoalText?.trim() || input.goalText.trim();
    return {
      status: "ready",
      intentSummary: outcome,
      primaryOutcome: outcome,
      refinementIntent: "preserve_outcome",
      practiceEmphasis: false,
      candidateKnowledgeIds: preservedIds,
      targetReasons: preservedIds.map((knowledgeId) => ({ knowledgeId, reason: "保留原始学习目标中已经验证的核心学习内容。" }))
    };
  }

  const generated = await generator.generateJson({
    stage: "goal-resolution", promptVersion: "goal-resolution-v4", schemaVersion: "3", temperature: 0, maxTokens: 1200,
    system: goalLanguagePrompt,
    user: JSON.stringify({
      goalText: input.goalText,
      goalTextRole: input.conversationContext?.length ? "answer_to_latest_clarification" : "initial_goal",
      previousGoalText: input.previousGoalText,
      conversationContext: input.conversationContext,
      visibleKnowledgeCatalog: catalog
    })
  });
  return validateGoalLanguageResolution(generated.value, catalogIds);
}
