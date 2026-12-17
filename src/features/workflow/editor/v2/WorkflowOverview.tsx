import type { WorkflowDefinitionV2 } from "../../domain/v2/types";

type OverviewDefinition = Pick<WorkflowDefinitionV2, "name" | "description">;

export function WorkflowOverview({ definition }: { definition: OverviewDefinition }) {
  return (
    <details className="wf-overview">
      <summary>流程说明</summary>
      <div>
        <strong>{definition.name}</strong>
        {definition.description?.trim() && <p>{definition.description}</p>}
      </div>
    </details>
  );
}
