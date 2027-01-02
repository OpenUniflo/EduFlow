import type { MouseEvent } from "react";
import { useActivationGuard } from "@/shared/ui/useActivationGuard";

// A shorter point can replace the neighbour button with a task under the
// pointer. Keep this guard above the keyed content, scoped to point actions.
export function usePointActivation(point?: string) {
  const accept = useActivationGuard(point);
  return (event: MouseEvent) => {
    if (!(event.target as Element).closest(".ef-trail-open, .ef-study-content button, .ef-study-content a, .ct-order-actions button, .ct-sort, .ct-chapter-add")) return;
    if (!accept(event) || event.detail > 1) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}
