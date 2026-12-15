import { checkFileCopies } from "@/features/workflow/browser/localFiles";
import type { PracticeRun } from "./model";
import { projectRuns } from "./submission";

export async function prepareSubmission(runs: PracticeRun[]) {
  const projected = projectRuns(runs);
  await checkFileCopies(runs.map(run=>run.input), projected);
  return projected;
}
