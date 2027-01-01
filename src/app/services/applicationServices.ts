import { frontendDemo } from "@/shared/api/previewTransport";
import { ReleaseFailure, releaseCache, waitForRelease } from "@/shared/api/releaseClient";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import { hydrateFeatures, type DeploymentFeatures } from "@/shared/browser/deploymentFeatures";
import { computeNavigationPlan } from "@/shared/learning/navigationEngine";
import type { NavigationDecision, NavigationEngineInput } from "@/shared/learning/navigation";
import type { CourseCreationService } from "@/features/course/creation/CourseCreationService";
import type { CourseRepository } from "@/features/course/repository/CourseRepository";
import { BackendCourseCreationService } from "@/features/course/creation/BackendCourseCreationService";
import { DomainGovernanceService } from "@/features/knowledge/domain/DomainGovernanceService";
import { ApiDomainGovernanceRepository } from "@/features/knowledge/domain/ApiDomainGovernanceRepository";
import type { DomainGovernanceRepository, DomainGovernanceState } from "@/features/knowledge/domain/DomainGovernanceRepository";
import { ApiKnowledgeRepository } from "@/features/knowledge/repository/ApiKnowledgeRepository";
import { globalKnowledgeAccess, type KnowledgeRepository } from "@/features/knowledge/repository/KnowledgeRepository";
import type { UserKnowledgeRepository } from "@/features/profile/UserKnowledgeRepository";
import { ApiUserKnowledgeRepository } from "@/features/profile/ApiUserKnowledgeRepository";
import type { LearningProgressRepository } from "@/features/learning/progress/LearningProgressRepository";
import { activityConflict, observedActivity } from "@/features/learning/progress/courseActivity";
import { ApiLearningProgressRepository } from "@/features/learning/progress/ApiLearningProgressRepository";
import { ApiMicroLearningRepository } from "@/features/learning/micro/ApiMicroLearningRepository";
import type { MicroLearningPath, MicroLearningRepository } from "@/features/learning/micro/microLearning";
import { ApiLearnerStateService } from "@/features/learning/state/ApiLearnerStateService";
import { ApiCourseRepository } from "@/features/course/repository/ApiCourseRepository";
import { ApiCourseAuthoringDraftRepository } from "@/features/course/authoring/ApiCourseAuthoringDraftRepository";
import type { CourseAuthoringDraftRepository } from "@/features/course/authoring/CourseAuthoringDraftRepository";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { ApiRequestError, apiRequest } from "@/shared/api/apiClient";
import type { KnowledgeGraph } from "@/features/knowledge/types";
import type { UserAssignmentState, UserCourseState } from "@/features/course/types";
import type { UserCapability, UserRole } from "@/features/auth/types";
import type { UserKnowledgeRecord } from "@/features/profile/types";
import { previewApplicationServices, type ApplicationPreviewServices } from "./previewServices";
import { browserFirstRelease } from "@/shared/browser/release";
import { loadPublishedCatalog } from "@/shared/browser/publishedCatalog";
import { forgetBrowserModelKey } from "@/shared/browser/modelClient";
import {availablePublishedCourses} from "@/features/course/runtime/courseAvailability";
import type { CourseRuntimeData } from "@/features/course/runtime/courseRuntime";
import { EMPTY_HOME_MAINLINE_CONFIG, SupabaseHomeMainlineConfigRepository, type HomeMainlineConfigRepository } from "@/features/home/HomeMainlineConfigRepository";
import { overlayPrivateKnowledge } from "./publishedKnowledgeOverlay";

export type ApplicationServices = {
  courseRepository: CourseRepository;
  knowledgeRepository: KnowledgeRepository;
  userKnowledgeRepository: UserKnowledgeRepository;
  learningProgressRepository: LearningProgressRepository;
  microLearningRepository: MicroLearningRepository;
  learnerStateService: ApiLearnerStateService;
  domainGovernanceRepository: DomainGovernanceRepository;
  domainGovernanceService: DomainGovernanceService;
  courseCreationService: CourseCreationService;
  courseAuthoringDraftRepository: CourseAuthoringDraftRepository;
  homeMainlineConfigRepository: HomeMainlineConfigRepository;
  /** Feature Preview sources are injected here; real page wiring arrives in P1+. */
  preview?: ApplicationPreviewServices;
};

const knowledgeRepository = new ApiKnowledgeRepository();
const courseRepository = new ApiCourseRepository(knowledgeRepository);
const userKnowledgeRepository = new ApiUserKnowledgeRepository();
const learningProgressRepository = new ApiLearningProgressRepository();
const microLearningRepository = new ApiMicroLearningRepository();
let browserAccount: string | undefined;
let learnerSession:{userId:string; refresh?:symbol}|undefined;
if (browserFirstRelease) microLearningRepository.subscribe(() => {
  if (browserAccount) userKnowledgeRepository.hydrate(microLearningRepository.browserKnowledgeProjection());
});
const learnerStateService = new ApiLearnerStateService(refreshLearnerState, browserFirstRelease ? {
  async startMaterial(courseId, expectedUserId) {
    if (!browserAccount || browserAccount !== expectedUserId) throw new Error("账号已切换，请重新打开课程。");
    const state = await learningProgressRepository.activateCourse(courseId, expectedUserId);
    return { status: "started", activityVersion: state.activityVersion, activityMatched: state.activityMatched, changed: state.changed === true };
  },
  inspectNavigation:coursePreviewEnabled ? undefined : async (courseId)=>getBrowserNavigation(courseId),
  async getNavigation(courseId) {
    if(coursePreviewEnabled)return apiRequest<NavigationDecision>("/api/navigation?courseId="+encodeURIComponent(courseId));
    return getBrowserNavigation(courseId);
  },
} : undefined);
const courseAuthoringDraftRepository = new ApiCourseAuthoringDraftRepository();
const homeMainlineConfigRepository: HomeMainlineConfigRepository = browserFirstRelease || frontendDemo
  ? { load: async () => EMPTY_HOME_MAINLINE_CONFIG, cached: () => EMPTY_HOME_MAINLINE_CONFIG }
  : new SupabaseHomeMainlineConfigRepository();
const domainGovernanceRepository = new ApiDomainGovernanceRepository();
const domainGovernanceService = new DomainGovernanceService(knowledgeRepository, domainGovernanceRepository);

export const applicationServices: ApplicationServices = {
  courseRepository,
  knowledgeRepository,
  userKnowledgeRepository,
  learningProgressRepository,
  microLearningRepository,
  learnerStateService,
  domainGovernanceRepository,
  domainGovernanceService,
  courseAuthoringDraftRepository,
  homeMainlineConfigRepository,
  courseCreationService: new BackendCourseCreationService(),
  preview: previewApplicationServices
};

export function getBrowserNavigation(courseId: string): NavigationDecision {
  const runtime = courseRepository.getCourse(courseId);
  if (!runtime) throw new Error("课程尚未加载。");
  const graph = knowledgeRepository.getVisibleGraph(globalKnowledgeAccess);
  const title = new Map(graph.nodes.map(node => [node.id, node.title]));
  const lessonOrder = new Map(runtime.lessons.map(lesson => [lesson.id, lesson.order]));
  const courseNodes = new Map<string, NavigationEngineInput["nodes"][number]>();
  for (const coverage of runtime.curriculumCoverages) {
    if (courseNodes.has(coverage.nodeId) || !title.has(coverage.nodeId)) continue;
    courseNodes.set(coverage.nodeId, { id: coverage.nodeId, title: title.get(coverage.nodeId)!, lessonOrder: lessonOrder.get(coverage.lessonId) ?? 0, coverageOrder: coverage.order });
  }
  const paths = [...courseNodes.values()].flatMap(node => {
    const path = microLearningRepository.getPath(node.id, { courseId, mode: "learn" });
    return path ? [{ node, path }] : [];
  });
  const completed = paths.filter(({ path }) => microLearningRepository.getPathProgress(path.id)?.status === "completed");
  const assignmentOrder = new Map(runtime.assignments.map(assignment => [assignment.id, assignment.order]));
  const materialOrder = new Map(runtime.materials.map(material => [material.id, material.order]));
  const plan = computeNavigationPlan({
    courseId, nodes: [...courseNodes.values()], targetNodeIds: runtime.targetKnowledge?.filter(item => item.required).map(item => item.nodeId) ?? [],
    prerequisiteEdges: graph.edges.flatMap(edge => edge.relation === "prerequisite" && !edge.teachingExcludedCourseIds?.includes(courseId) ? [{ source: edge.source, target: edge.target, strength: edge.strength }] : []),
    knowledgeStatuses: Object.fromEntries(completed.map(({ node }) => [node.id, "learned" as const])),
    microPaths: paths.map(({ node, path }) => ({ id: path.id, nodeId: node.id, order: 0, required: path.required })),
    completedMicroPathIds: completed.map(({ path }) => path.id),
    assignments: runtime.assignmentCoverages.map(coverage => ({ id: coverage.assignmentId, nodeId: coverage.nodeId, order: assignmentOrder.get(coverage.assignmentId) ?? 0, required: Boolean(coverage.required) })),
    assignmentOutcomes: {},
    materials: runtime.materialKnowledgeCoverages.map(coverage => ({ id: coverage.materialId, nodeId: coverage.nodeId, order: materialOrder.get(coverage.materialId) ?? 0 })),
  });
  return { ...plan, decisionId: `browser:${courseId}`, decidedAt: new Date().toISOString() };
}

let publishedVersion = "";
let privateCourseRead: { userId: string; courses: CourseRuntimeData[]; excluded?:string[]; unavailable: boolean; knowledge?: KnowledgeHydration } | undefined;

export function browserPrivateCoursesUnavailable(userId: string) {
  return privateCourseRead?.userId === userId && privateCourseRead.unavailable;
}

async function loadBrowserPrivateCourses(userId: string) {
  await waitForRelease();
  const session=learnerSession;
  const last = privateCourseRead?.userId === userId ? privateCourseRead : undefined;
  if (!navigator.onLine) return last?.courses ?? [];
  for (let attempt = 0; ; attempt++) {
    try {
      const { courses,excluded } = await apiRequest<{ courses: CourseRuntimeData[];excluded?:string[] }>("/api/courses?view=private");
      if(session!==learnerSession) return [];
      privateCourseRead = { userId, courses, excluded, unavailable: false, knowledge: last?.knowledge };
      return courses;
    } catch (error) {
      if(session!==learnerSession) return [];
      if (error instanceof ReleaseFailure || error instanceof ApiRequestError && error.status === 401) throw error;
      const transient = !(error instanceof ApiRequestError) || error.status >= 500;
      if (attempt === 0 && transient) continue;
      console.warn("Private course list unavailable", error instanceof ApiRequestError ? error.status : "network");
      const courses = transient ? last?.courses ?? [] : [];
      privateCourseRead = { userId, courses, excluded:last?.excluded, unavailable: true, knowledge: transient ? last?.knowledge : undefined };
      return courses;
    }
  }
}

type KnowledgeHydration = { features?: DeploymentFeatures; graph: KnowledgeGraph; governance: DomainGovernanceState; profile: { displayName: string; role: UserRole; capabilities: UserCapability[] } | null };

type Profile = NonNullable<KnowledgeHydration["profile"]>;
let sampleSession: ((account?: {userId:string; profile: Profile}) => void) | undefined;

export function bindSampleSession(setAccount: NonNullable<typeof sampleSession>) {
  if (!frontendDemo) throw Error("未开启前端演示。");
  sampleSession = setAccount;
}

async function hydrateCatalog(userId?: string, publication?: Awaited<ReturnType<typeof loadPublishedCatalog>>) {
  const session=learnerSession;
  const snapshot = browserFirstRelease ? publication ?? await loadPublishedCatalog() : undefined;
  if(session!==learnerSession) return null;
  const publishedCourses = snapshot?.courses as { courses: CourseRuntimeData[] } | undefined;
  const privateCourses = snapshot && userId ? await loadBrowserPrivateCourses(userId) : [];
  const privateState = userId && privateCourseRead?.userId === userId ? privateCourseRead : undefined;
  let knowledge: KnowledgeHydration;
  if (snapshot) {
    knowledge = snapshot.knowledge as KnowledgeHydration;
    if (userId && privateCourses.length && privateState) {
      const authorized = privateState.knowledge && (!navigator.onLine || privateState.unavailable)
        ? privateState.knowledge : await apiRequest<KnowledgeHydration>("/api/knowledge");
      if (privateCourseRead === privateState) privateState.knowledge = authorized;
      knowledge = { ...knowledge, graph: overlayPrivateKnowledge(knowledge.graph, authorized.graph, userId) };
    }
  } else {
    knowledge = await apiRequest<KnowledgeHydration>("/api/knowledge");
  }
  if(session!==learnerSession) return null;
  if (!snapshot) hydrateFeatures(knowledge.features);
  knowledgeRepository.hydrate(knowledge.graph);
  previewApplicationServices.bindKnowledgeCatalog(knowledge.graph.nodes.filter((node) => node.status === "active").map((node) => node.id));
  domainGovernanceRepository.hydrate(knowledge.governance);
  domainGovernanceService.reloadFromRepository();
  await Promise.all([
    courseRepository.hydrate(userId, publishedCourses && { courses: availablePublishedCourses(publishedCourses.courses,privateCourses,privateState?.excluded) }),
    microLearningRepository.hydrate(userId, snapshot?.micro as { paths: MicroLearningPath[] } | undefined),
  ]);
  if(session!==learnerSession) return null;
  if (snapshot) publishedVersion = snapshot.manifest.version;
  return knowledge.profile;
}

/** Public catalog hydration never creates a learner identity or requests user state. */
export async function hydratePublicApplicationServices() {
  await hydrateCatalog();
}

export async function hydrateApplicationServices(userId: string) {
  if(learnerSession && learnerSession.userId!==userId) resetAuthenticatedApplicationServices();
  const session={userId};
  learnerSession=session;
  function assertSession(){
    if(session!==learnerSession) throw new Error("学习账号已切换。");
  }
  if (frontendDemo) {
    const profile = await apiRequest<Profile>("/api/knowledge?view=profile");
    assertSession();
    if (!sampleSession || !["teacher","student","admin"].includes(profile.role)) throw Error("请核对登录角色。");
    const {role,capabilities}=profile;
    sampleSession({userId,profile:{role,capabilities,displayName:role==="student"?"林同学":role==="teacher"?"陈老师":"管理员"}});
  }
  const catalogProfile = await hydrateCatalog(userId);
  assertSession();
  if (browserFirstRelease) {
    browserAccount = userId;
    userKnowledgeRepository.hydrate(microLearningRepository.browserKnowledgeProjection());
    await learningProgressRepository.hydrateBrowserAccount(userId, courseRepository.listCourseRuntimes().map((runtime) => runtime.course.id));
    assertSession();
    if (!navigator.onLine) {
      const cachedProfile = await readAccountData<Profile>(userId, releaseCache("browser-profile"));
      if (!cachedProfile) throw new Error("Reconnect once to load the account profile.");
      assertSession();
      return cachedProfile;
    }
    const identity = await apiRequest<(Profile | Pick<KnowledgeHydration, "profile">) & { features?: DeploymentFeatures }>("/api/knowledge?view=profile");
    assertSession();
    hydrateFeatures(identity.features);
    if(coursePreviewEnabled){
      await refreshLearnerState(userId);
      assertSession();
    }
    const profile = "profile" in identity ? identity.profile : identity;
    if (!profile) throw new Error("Authenticated profile hydration returned no profile");
    await updateAccountData<Profile>(userId, releaseCache("browser-profile"), () => profile).catch(() => undefined);
    assertSession();
    return profile;
  }
  const profile = catalogProfile;
  if (!profile) throw new Error("Authenticated profile hydration returned no profile");
  await refreshLearnerState(userId);
  assertSession();
  return profile;
}

export async function refreshBrowserPublication() {
  if (!browserFirstRelease) return false;
  const previous = publishedVersion;
  const snapshot = await loadPublishedCatalog();
  if (snapshot.manifest.version === previous) return false;
  await hydrateCatalog(browserAccount, snapshot);
  return true;
}

export async function retryBrowserPrivateCourses(userId: string) {
  if (browserFirstRelease && browserAccount === userId) await hydrateCatalog(userId);
}

/** Invalidated on logout, a different login and a new session for the same account. */
export function captureLearnerSession(userId: string) {
  const session = learnerSession;
  return () => session?.userId === userId && session === learnerSession;
}

function beginLearnerRefresh(userId: string) {
  const session=learnerSession;
  if(session?.userId!==userId) return () => false;
  const refresh = Symbol();
  session.refresh = refresh;
  return () => session === learnerSession && session.refresh === refresh;
}

async function readLearnerProgress(userId: string, current: () => boolean) {
  const before = await learningProgressRepository.prepareRefresh();
  if (!current()) return;
  const progress = await apiRequest<{ userKnowledge: UserKnowledgeRecord[]; courseStates: UserCourseState[] }>("/api/progress");
  if (!current()) return;
  userKnowledgeRepository.hydrate(progress.userKnowledge);
  learningProgressRepository.hydrate(userId, courseRepository.listCourseRuntimes().map((runtime) => runtime.course.id), progress.courseStates, before);
  return progress.courseStates;
}

/** A cached write response cannot confirm that enrollment is still current. */
export async function refreshCourseActivity(userId: string, expected?: { courseId: string; activityVersion?: string; activityMatched: boolean | undefined }) {
  const current = beginLearnerRefresh(userId);
  if (!current() || browserFirstRelease && browserAccount !== userId) throw activityConflict();
  const rows = browserFirstRelease
    ? await learningProgressRepository.hydrateBrowserAccount(userId,
      courseRepository.listCourseRuntimes().map(runtime => runtime.course.id), current)
    : await readLearnerProgress(userId, current);
  if (!current() || !rows) throw activityConflict();
  if (expected) {
    const stored = rows.find(row => row.userId === userId && row.courseId === expected.courseId);
    const visible = learningProgressRepository.getCourseState(userId, expected.courseId);
    // A stale no-op can read the new facts, but only the original matched
    // intent and a still-current durable receipt may open the destination.
    if (expected.activityMatched !== true || !stored?.isActive || !visible.isActive || observedActivity(stored) !== expected.activityVersion ||
        visible.activityVersion !== expected.activityVersion) throw activityConflict();
  }
}

/** Refreshes durable learner projections after a state-machine action. */
export async function refreshLearnerState(userId: string) {
  const current = beginLearnerRefresh(userId);
  if (!current()) return;
  if (browserFirstRelease) {
    const { reviews,readings } = await apiRequest<{ readings?:Record<string,UserCourseState["readingResults"]>;reviews?: Record<string, Record<string, UserAssignmentState>> }>("/api/progress?view=reviews");
    if (current() && reviews) learningProgressRepository.mergeBrowserReviews(userId, reviews,readings);
    return;
  }
  await readLearnerProgress(userId, current);
}

/** Synchronously drops every user-scoped projection before another identity can hydrate. */
export function resetAuthenticatedApplicationServices() {
  learnerSession=undefined;
  sampleSession?.();
  browserAccount = undefined;
  privateCourseRead = undefined;
  forgetBrowserModelKey();
  courseRepository.resetAuthenticatedState();
  knowledgeRepository.hydrate({nodes:[],edges:[],revisions:[]});
  previewApplicationServices.bindKnowledgeCatalog([]);
  domainGovernanceRepository.hydrate({domains:[],assignments:[],candidates:[],proposals:[],revision:0});
  domainGovernanceService.reloadFromRepository();
  userKnowledgeRepository.hydrate([]);
  learningProgressRepository.resetAuthenticatedState();
  microLearningRepository.resetAuthenticatedState();
}
