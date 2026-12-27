import { useCallback, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { applicationServices, captureLearnerSession, refreshLearnerState } from "@/app/services/applicationServices";
import { browserFirstRelease } from "@/shared/browser/release";
import { activityConflict, observedActivity } from "./courseActivity";

type Launch = { courseId: string; revision: string; to: string; onError(error: unknown): void } &
  ({ assignmentId: string } | { materialId: string; nodeId: string; segmentId?: string; returnTo?: string });

/** Never carry a delayed start through another login, page or launch. */
export function useLearningLaunch(actor?: string) {
  const navigate = useNavigate();
  const { key } = useLocation();
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current++; }, [actor, key]);
  return useCallback(async (target: Launch) => {
    if (!actor) return;
    const session = captureLearnerSession(actor);
    const current = ++generation.current;
    const live = () => session() && generation.current === current;
    if (!live()) return;
    const { courseId, revision } = target;
    const { learnerStateService, learningProgressRepository } = applicationServices;
    const course = () => learningProgressRepository.getCourseState(actor, courseId);
    try {
      if ("assignmentId" in target) {
        await learnerStateService.startAssignment(courseId, target.assignmentId, undefined, false, undefined,
          { expectedUserId: actor, courseRevision: revision });
        if (!live()) return;
        await refreshLearnerState(actor);
        if (live()) navigate(target.to);
        return;
      }
      const observed = observedActivity(course());
      const response = await learnerStateService.startMaterial(courseId, target.materialId, target.nodeId,
        revision, actor, target.segmentId, observed);
      if (!live()) return;
      if (!browserFirstRelease) await refreshLearnerState(actor);
      if (!live()) return;
      const version = response.activityVersion;
      if (!version || !course().isActive || course().activityVersion !== version ||
          (!response.changed && version !== observed)) throw activityConflict();
      navigate(target.to, { state: { returnTo: target.returnTo, readingOwner: actor, activityVersion: version } });
    } catch (error) {
      if (live()) target.onError(error);
    }
  }, [actor, navigate]);
}
