import { generateCourseCreatorProposalWith } from "../../src/features/course/creation/courseCreatorProposal.js";
import { createJsonGenerationClient } from "./llm.js";

export { parseGeneratedCourseCreatorProposal, type GeneratedCourseCreatorProposal } from "../../src/features/course/creation/courseCreatorProposal.js";

export function isCourseCreatorProviderUnavailable(error: unknown) {
  return error instanceof TypeError || (error instanceof Error && /(?:fetch|network|timeout|timed out|ECONN|provider|upstream|socket)/i.test(error.message));
}

export function generateCourseCreatorProposal(input: Parameters<typeof generateCourseCreatorProposalWith>[0], generator: Parameters<typeof generateCourseCreatorProposalWith>[1] = createJsonGenerationClient()) {
  return generateCourseCreatorProposalWith(input, generator);
}
