import { z } from "zod";

const targetReasonSchema = z.object({
  knowledgeId: z.string().trim().min(1),
  reason: z.string().trim().min(1).max(300)
});

const outputSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    intentSummary: z.string().trim().min(1).max(500),
    primaryOutcome: z.string().trim().min(1).max(500),
    refinementIntent: z.enum(["preserve_outcome", "change_outcome"]),
    practiceEmphasis: z.boolean(),
    candidateKnowledgeIds: z.array(z.string().trim().min(1)).min(1).max(6),
    targetReasons: z.array(targetReasonSchema).min(1).max(6)
  }),
  z.object({
    status: z.literal("needs_clarification"),
    intentSummary: z.string().trim().min(1).max(500),
    clarificationQuestion: z.string().trim().min(1).max(500)
  }),
  z.object({
    status: z.literal("no_match"),
    intentSummary: z.string().trim().min(1).max(500),
    primaryOutcome: z.string().trim().min(1).max(500),
    practiceEmphasis: z.boolean(),
    reason: z.string().trim().min(1).max(500)
  })
]);

export type GoalLanguageResolution = z.infer<typeof outputSchema>;

export function parseGoalLanguageResolution(value: unknown): GoalLanguageResolution {
  return outputSchema.parse(value);
}

export const goalLanguagePrompt = `You are the single language-understanding adapter for EduFlow Goal Planner. Decide Goal clarity independently from catalog coverage. Return exactly one strict JSON shape with status ready, needs_clarification, or no_match. A Goal is clear once the learner names a concrete capability or deliverable class well enough to choose direct target Knowledge. Do not ask about theory depth, training mechanics, optimization, evaluation, UI versus command line, packaging, deployment, framework, device, hosting, delivery format, pace, or practice style when those choices would not change the direct outcome identity. Preserve an explicitly stated hands-on, project, implementation, or build preference only as the boolean practiceEmphasis; it must not change Goal clarity or target identity. Use needs_clarification only when different learner answers would materially change that identity. Use no_match only when the Goal is already clear but no visible active catalog identity directly supports it. For ready, select at most 6 real catalog IDs that directly constitute one primary outcome; exclude prerequisites, background, internal mechanisms, adjacent topics, and alternatives. If one atomic identity names the concrete capability or artifact, prefer it alone. Every candidate must have exactly one reason. Never invent an ID, Course, score, prerequisite, or learning path. Return ready as {"status":"ready","intentSummary":"...","primaryOutcome":"...","refinementIntent":"preserve_outcome|change_outcome","practiceEmphasis":boolean,"candidateKnowledgeIds":["..."],"targetReasons":[{"knowledgeId":"...","reason":"..."}]}; needs_clarification as {"status":"needs_clarification","intentSummary":"...","clarificationQuestion":"..."}; no_match as {"status":"no_match","intentSummary":"...","primaryOutcome":"...","practiceEmphasis":boolean,"reason":"..."}.`;

export function validateGoalLanguageResolution(value: unknown, catalogIds: ReadonlySet<string>): GoalLanguageResolution {
  const parsed = parseGoalLanguageResolution(value);
  if (parsed.status !== "ready") return parsed;

  const candidateIds = [...new Set(parsed.candidateKnowledgeIds)];
  const reasonIds = parsed.targetReasons.map((item) => item.knowledgeId);
  if (
    candidateIds.some((id) => !catalogIds.has(id))
    || reasonIds.length !== candidateIds.length
    || reasonIds.some((id) => !candidateIds.includes(id))
    || new Set(reasonIds).size !== reasonIds.length
  ) throw new Error("Goal candidate identities failed catalog validation");

  return {
    ...parsed,
    candidateKnowledgeIds: candidateIds,
    targetReasons: candidateIds.map((knowledgeId) => parsed.targetReasons.find((reason) => reason.knowledgeId === knowledgeId)!)
  };
}
