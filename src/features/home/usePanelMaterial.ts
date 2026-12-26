import { useEffect, useState } from "react";
import { applicationServices } from "@/app/services/applicationServices";
import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { matchesPublishedEdition } from "@/features/course/runtime/courseRuntime";
import { observeClasswork } from "@/features/course/classroom/client";
import { verifyMaterialVisit, type MaterialVisit } from "@/features/material/ApiMaterialStorageService";
import { sortMaterialSegments } from "@/features/material/materialOrdering";
import type { Material, MaterialSegment } from "@/features/course/types";
import type { RightPanel } from "./rightPanel";

type Reference = Omit<Extract<RightPanel, { kind: "material" }>, "kind">;
export type PanelMaterial = { material: Material; segment?: MaterialSegment; visit?: MaterialVisit };

/** A card, its active context and the expanded reader must refer to the same
 * authorized material. An old card without an edition cannot pick today's. */
export async function readPanelMaterial(ref: Reference, actor: string, signal: AbortSignal): Promise<PanelMaterial | null> {
  const { courseId, materialId, segmentId, revision } = ref;
  const runtime = applicationServices.courseRepository.getCourse(courseId);
  const material = runtime?.materials.find(item => item.id === materialId && item.courseId === courseId);
  if (!runtime || !material) return null;
  const segment = segmentId ? material.segments.find(item => item.id === segmentId) : sortMaterialSegments(material)[0];
  if (segmentId && !segment) return null;
  if (!coursePreviewEnabled) return revision ? null : { material, segment };
  if (!revision || !matchesPublishedEdition(runtime, actor, [revision])) return null;
  const visit = { actor, edition: revision, design: false };
  await verifyMaterialVisit(courseId, materialId, visit, signal);
  if (signal.aborted || applicationServices.courseRepository.getCourse(courseId) !== runtime) return null;
  return { material, segment, visit };
}

export function usePanelMaterial(panel: RightPanel, actor: string) {
  const selected = panel.kind === "material" ? panel : null;
  const [state, setState] = useState<{ ref: Reference; actor: string; value: PanelMaterial | null }>();
  useEffect(() => {
    if (!selected) { setState(undefined); return; }
    let pending: AbortController | undefined;
    function refresh() {
      if (!selected) return;
      pending?.abort();
      const { signal } = pending = new AbortController();
      void readPanelMaterial(selected, actor, signal).catch(() => null).then(value => {
        if (!signal.aborted) setState({ ref: selected, actor, value });
      });
    }
    refresh();
    const unsubscribe = coursePreviewEnabled ? observeClasswork(refresh) : undefined;
    return () => { pending?.abort(); unsubscribe?.(); };
  }, [selected, actor]);
  return state?.actor === actor && state.ref === selected ? state.value : undefined;
}
