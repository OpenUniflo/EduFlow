import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";

import { browserFirstRelease } from "@/shared/browser/release";

type Scope = string | null;
type Surface = "personal_route" | "alternative_list" | "posttest" | "next_step";
export type ActivityChoice = {
  decisionId: string;
  eventId: string;
  pathId: string;
  scope: Scope;
  posttest?: { pathId: string; title: string; nodeId: string };
};

function deliver(body: Record<string, unknown>) {
  if (browserFirstRelease) return Promise.resolve(undefined);
  return apiRequest("/api/navigation", { method: "POST", keepalive: true,
    body: JSON.stringify({ action: "personal-learning-event", ...body }) });
}

/** One exposure per displayed decision/scope. Retry the same event IDs after transport errors. */
export function useActivityOffer(decisionId: string | undefined, assignments: Scope[], surface: Surface, autoShow = true) {
  const signature = JSON.stringify(assignments);
  const offers = useMemo(() => new Map((JSON.parse(signature) as Scope[]).map(scope => [scope, {
    eventId: crypto.randomUUID(), pending: new Map<string,string>(), shown: undefined as Promise<unknown> | undefined
  }])), [signature, decisionId, surface]);
  const [error,setError] = useState("");
  const show = useMemo(() => (scope: Scope) => {
    const offer = offers.get(scope);
    if (!decisionId || !offer) return;
    offer.shown ??= deliver({decisionId, surface, goalAssignmentId:scope, eventType:"shown",eventId:offer.eventId})
      .catch(cause => { offer.shown=undefined; throw cause; });
    return offer.shown;
  }, [decisionId,offers,surface]);
  useEffect(() => {
    setError("");
    if (autoShow) for (const scope of offers.keys()) void show(scope)?.catch(() => undefined);
  }, [offers,show,autoShow]);
  async function select(pathId: string, scope: Scope, parentChoiceId?: string): Promise<ActivityChoice | undefined> {
    const offer = offers.get(scope);
    if (!decisionId || !offer) return;
    setError("");
    const eventId = offer.pending.get(pathId) ?? crypto.randomUUID();
    offer.pending.set(pathId,eventId);
    try {
      await show(scope);
      await deliver({decisionId,surface,goalAssignmentId:scope,eventType:"opened",pathId,eventId,
        exposureId:offer.eventId,parentChoiceId});
      offer.pending.delete(pathId);
      return {decisionId,eventId,pathId,scope};
    } catch {
      setError("学习选择尚未保存，请重试。");
    }
  }
  return {select,show,error};
}
