import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MicroStepList } from "./MicroStepList";
import { MicroUnitRail } from "./MicroUnitRail";
import { microStepPosition, type MicroLearningPath } from "./microLearning";

it("numbers imported units by the same displayed order during study and review", () => {
  const path: MicroLearningPath = {
    id: "path", knowledgeId: "point", scope: "global", title: "Reading",
    estimatedMinutes: 2, mode: "learn", required: true, status: "published",
    units: [1, 10].map(position => ({
      id: String(position), pathId: "path", title: "Unit", position, estimatedMinutes: 1, required: true,
      steps: [{ id: "step-" + position, kind: "explanation", title: "Read", body: "Text" }]
    }))
  };
  const repository = { getUnitProgress: () => undefined };
  const rail = renderToStaticMarkup(<MicroUnitRail path={path} repository={repository} />);
  const review = renderToStaticMarkup(<MicroStepList path={path} repository={repository} onSelect={() => {}} />);
  for (const unit of path.units) {
    const index = microStepPosition(path, unit.id, unit.steps[0].id)!.unitIndex;
    expect(rail).toContain(`aria-hidden="true">${index}</span>`);
    expect(review).toContain(`第 ${index} 单元`);
  }
});
