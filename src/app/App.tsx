import { frontendDemo } from "@/shared/api/previewTransport";
import { PracticePreviewContext, type PracticePreviewSource } from "@/features/course/classroom/practicePreviewContext";
import { MicroSyncNotice } from "./integrations/MicroSyncNotice";
import { browserAI, browserFirstRelease, browserWorkflow } from "@/shared/browser/release";
import { coursePreviewEnabled, atlasEnabled } from "@/shared/atlasVisibility";
import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { Navigate, Route as RouterRoute, Routes, useLocation, useMatch, useNavigate, useParams } from "react-router-dom";
import { Network } from "lucide-react";
import { AuthProvider } from "@/features/auth/AuthContext";
import { clearSavedResponseDrafts } from "@/features/workflow/editor/v2/responseDraft";
import type { MockSession } from "@/features/auth/types";
import { canManageCourses, canManageKnowledgeDomains } from "@/features/auth/capabilities";
import { AuthPage } from "@/features/auth/pages/AuthPage";
import { ForgotPasswordPage } from "@/features/auth/pages/ForgotPasswordPage";
import { ResetPasswordPage } from "@/features/auth/pages/ResetPasswordPage";
import { isPasswordResetEnabled } from "@/features/auth/passwordReset";
import { AppChrome } from "@/app/components/AppChrome";
import { GlobalCommandPalette } from "@/app/components/GlobalCommandPalette";
import { NotFoundPage } from "@/app/pages/PlaceholderPages";
import { EMPTY_SETTINGS_PREVIEW } from "@/features/settings/model/settingsForm";
import { PublicHomePage } from "@/app/pages/PublicHomePage";
import { applicationServices, browserPrivateCoursesUnavailable, hydrateApplicationServices, hydratePublicApplicationServices, refreshBrowserPublication, resetAuthenticatedApplicationServices, retryBrowserPrivateCourses } from "@/app/services/applicationServices";
import { resolveWorkflowAssignmentContext } from "@/app/integrations/workflowAssignmentIntegration";
import { workflowAssignmentUrl } from "@/features/learning/progress/progressService";
import { LearningPage } from "@/features/learning/pages/LearningPage";
import { MicroLearningExperience } from "@/features/learning/micro/MicroLearningExperience";
import { retireLegacyWorkflowStorage } from "@/features/workflow/editor/v2/retireLegacyStorage";
import type { WorkflowEditorFocus } from "@/features/workflow/domain/v2/types";
import { supabaseClient } from "@/shared/api/supabaseClient";
import { clearCourseEditorInputs } from "@/features/course/authoring/courseEditorInputs";
import { bindSessionView, sessionForView, sessionViewOwner } from "@/shared/api/sessionView";
import type { User } from "@supabase/supabase-js";
import { resolveLegacyRoute } from "@/app/legacyRoutes";
import { resolveKnowledgeUrlCompatibility } from "@/app/knowledgeUrlCompatibility";
import { globalKnowledgeAccess } from "@/features/knowledge/repository/KnowledgeRepository";
import type { KnowledgeNode } from "@/features/knowledge/types";
import { ApiRequestError } from "@/shared/api/apiClient";
import { CapabilityEvidenceBoundary } from "@/app/integrations/CapabilityEvidenceBoundary";
import { AssistantRuntimeProvider } from "@/features/assistant/AssistantRuntimeContext";
import { authGateState, resolveAuthRedirect } from "@/features/auth/authRedirect";
import { Button } from "@/shared/ui/Button";
import { ResourceCenterDialog } from "@/features/workflow/resources/ResourceCenterDialog";
import { clearBrowserToolCredentials } from "@/features/workflow/browser/browserTools";
import type { McpTab } from "@/features/workflow/resources/mcpMarketModel";
import { cleanMcpOAuthSearch, closeCurrentOAuthWindow, isMcpOAuthPopupReturn, notifyMcpOAuthResult, readMcpOAuthWindowResult } from "@/features/workflow/resources/mcpOAuthWindow";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { McpOAuthWindowResult } from "@/app/components/McpOAuthWindowResult";

const AdminPage = lazy(() => import("@/features/admin/AdminPage").then(module => ({ default: module.AdminPage })));
const ArchivePage = lazy(() => import("@/features/archive/pages/ArchivePage").then(module => ({ default: module.ArchivePage })));
const AssignmentExperiencePage = lazy(() => import("@/features/course/pages/AssignmentExperiencePage").then(module => ({ default: module.AssignmentExperiencePage })));
const CourseCreationWorkspacePage = lazy(() => import("@/features/course/pages/CourseCreationWorkspacePage").then(module => ({ default: module.CourseCreationWorkspacePage })));
const CourseGraphPage = lazy(() => import("@/features/course/pages/CourseGraphPage").then(module => ({ default: module.CourseGraphPage })));
const ManualCourseCreationPage = lazy(() => import("@/features/course/pages/ManualCourseCreationPage").then(module => ({ default: module.ManualCourseCreationPage })));
const SubmittedWorkRoute = lazy(() => import("@/features/course/classroom/SubmittedWorkRoute").then(module => ({ default: module.SubmittedWorkRoute })));
const LegacyTeacherSubmission = lazy(() => import("@/features/course/classroom/SubmittedWorkRoute").then(module => ({ default: module.LegacyTeacherSubmission })));
const SubmissionsPage = lazy(() => import("@/features/course/classroom/TeacherWork").then(module => ({ default: module.SubmissionsPage })));
const ComparePage = lazy(() => import("@/features/course/classroom/TeacherWork").then(module => ({ default: module.ComparePage })));
const ClassCourseEditor = lazy(()=>import("@/features/course/classroom/ClassCourseEditor").then(m=>({default:m.ClassCourseEditor})));
const StudentCourse = lazy(()=>import("@/features/course/classroom/StudentCourse").then(m=>({default:m.StudentCourse})));
const ClassesPage = lazy(() => import("@/features/course/classroom/ClassesPage"));
const CourseManagementPage = lazy(() => import("@/features/course/pages/CourseManagementPage").then(module => ({ default: module.CourseManagementPage })));
const LessonPage = lazy(() => import("@/features/material/pages/LessonPage").then(module => ({ default: module.LessonPage })));
const RecordsPage = lazy(() => import("@/features/records/pages/RecordsPage").then(module => ({ default: module.RecordsPage })));
const SettingsPage = lazy(() => import("@/features/settings/pages/SettingsPage").then(module => ({ default: module.SettingsPage })));
const WorkflowLibraryPage = lazy(() => import("@/features/workflow/pages/WorkflowLibraryPage").then(module => ({ default: module.WorkflowLibraryPage })));
const WorkWithLinks = lazy(() => import("@/features/course/classroom/TaskLink").then(m=>({default:m.WorkWithLinks})));
const WorkflowV2Route = lazy(() => import("@/features/workflow/pages/WorkflowV2Entry").then(module => ({ default: module.WorkflowV2Route })));

type GlobalResources = { tab: McpTab; focusRef: string; notice: string };

function GlobalResourceCenter({ view, onClose, onOpenReference }: { view: GlobalResources | null; onClose: () => void; onOpenReference: (workflowId: string) => void }) {
  const [environmentRef, setEnvironmentRef] = useState("");
  const [environmentLoading, setEnvironmentLoading] = useState(false);
  const [error, setError] = useState("");
  const [environmentAttempt, setEnvironmentAttempt] = useState(0);
  useEffect(() => {
    if (!view) { setEnvironmentRef(""); setEnvironmentLoading(false); setError(""); return; }
    let active = true;
    setEnvironmentRef(""); setEnvironmentLoading(true); setError("");
    workflowApiV2.environments()
      .then(result => { if (active) setEnvironmentRef(result.items[0]?.environmentRef ?? ""); })
      .catch(() => { if (active) setError("工作流服务暂时不可用，无法读取资源目录。"); })
      .finally(() => { if (active) setEnvironmentLoading(false); });
    return () => { active = false; };
  }, [view, environmentAttempt]);
  if (!view) return null;
  return <ResourceCenterDialog
    open
    environmentRef={environmentRef}
    environmentLoading={environmentLoading}
    environmentError={error}
    onRetryEnvironment={() => setEnvironmentAttempt(value => value + 1)}
    initialSection="mcp"
    initialMcpTab={view.tab}
    focusMcpRef={view.focusRef}
    notice={view.notice}
    onClose={onClose}
    onOpenReference={(row) => { onClose(); onOpenReference(row.workflowId); }}
    onResourcesChanged={() => undefined}
  />;
}

function workflowFocusFromState(state: unknown): WorkflowEditorFocus | undefined {
  if (!state || typeof state !== "object") return undefined;
  const value = (state as { workflowFocus?: unknown }).workflowFocus;
  if (!value || typeof value !== "object") return undefined;
  const { nodeId, graphPath } = value as { nodeId?: unknown; graphPath?: unknown };
  if (typeof nodeId !== "string" || !nodeId || nodeId.length > 200) return undefined;
  if (!Array.isArray(graphPath) || graphPath.length > 8) return undefined;
  if (!graphPath.every(segment => typeof segment === "string" && segment.length > 0 && segment.length <= 200)) return undefined;
  return { nodeId, graphPath: graphPath as string[] };
}

const passwordResetEnabled = isPasswordResetEnabled();

function AssistantRuntimeBoundary({ session, children }: { session: MockSession | null; children: ReactNode }) {
  return session ? <AssistantRuntimeProvider session={session}><CapabilityEvidenceBoundary session={session}>{children}</CapabilityEvidenceBoundary></AssistantRuntimeProvider> : children;
}

function SubmissionBookmark() {
  const {deliveryId} = useParams();
  const query = new URLSearchParams(useLocation().search);
  query.set("task", deliveryId ?? "");
  return <Navigate to={"/classwork/"+deliveryId+"/course?"+query} replace/>;
}

function LegacyRedirect() {
  const location = useLocation();
  const target = resolveLegacyRoute(location.pathname, location.search);
  return <Navigate to={`${target}${location.hash}`} replace />;
}

function KnowledgeCompatibilityRoute({ nodes, children }: { nodes: readonly KnowledgeNode[]; children: ReactNode }) {
  const location = useLocation();
  const target = resolveKnowledgeUrlCompatibility({ pathname: location.pathname, search: location.search, hash: location.hash, nodes });
  return target
    ? <Navigate to={`${target.pathname}${target.search}${target.hash}`} replace state={location.state} />
    : <>{children}</>;
}

function ConnectionScreen({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return (
    <main className="ef-connection ef-shell-bg">
      <section className="ef-connection-card ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24">
        <Network size={28} aria-hidden />
        <h1>{error ? "数据连接失败" : "正在连接 EduFlow…"}</h1>
        <p>{error ?? "正在读取公开学习内容与你的学习状态。"}</p>
        {error && onRetry ? <Button variant="primary" onClick={onRetry}>重新加载</Button> : null}
      </section>
    </main>
  );
}

const publicCatalogFailure = "公开学习内容加载失败，请重试。";

function accountSession(user: User, profile: Awaited<ReturnType<typeof hydrateApplicationServices>>): MockSession {
  const name = profile.displayName || user.email?.split("@")[0] || "学习者";
  return { userId: user.id, name, email: user.email ?? "", role: profile.role, capabilities: profile.capabilities, createdAt: user.created_at, emailVerified: Boolean(user.email_confirmed_at) };
}

// Only the isolated sample entry point supplies this adapter. A legacy
// bookmark opens the course itself, never a learner-side policy selector.
export default function App({ practicePreview }: { practicePreview?: PracticePreviewSource }) {
  const sample = useMatch("/preview/practice");
  if (sample) return <Navigate replace to={practicePreview?.entry ?? (atlasEnabled ? "/archive?focus=me" : "/")} />;
  return <PracticePreviewContext.Provider value={practicePreview}><Application /></PracticePreviewContext.Provider>;
}

function Application() {
  const navigate = useNavigate();
  const location = useLocation();
  const routeWorkflowId = useMatch("/works/:id")?.params.id;
  const [session, setSession] = useState<MockSession | null>(null);
  const authEpoch = useRef(0);
  const localSignIn = useRef(false);
  const resumeGuest = useEffectEvent(() => { void retryStartup(); });
  const [ready, setReady] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [retryingPrivateCourses, setRetryingPrivateCourses] = useState(false);
  const [startupError, setStartupError] = useState("");
  const [interruptedBrief, setInterruptedBrief] = useState<{ owner: string; id: string }>();
  const resumeBrief = interruptedBrief && location.pathname === "/courses/create" &&
    new URLSearchParams(location.search).get("localBriefId") === interruptedBrief.id;
  // Sign-out can arrive from another tab before the first request is sent.
  // Bind recovery to the visible workspace, including when no HTTP error exists.
  const rememberBrief = useEffectEvent(() => {
    const id = browserAI && location.pathname === "/courses/create" &&
      new URLSearchParams(location.search).get("localBriefId");
    if (session) setInterruptedBrief(id ? { owner: session.userId, id } : undefined);
  });
  const [globalResources, setGlobalResources] = useState<GlobalResources | null>(null);
  function resetAccount() {
    clearCourseEditorInputs();
    bindSessionView(null);
    clearBrowserToolCredentials();
    resetAuthenticatedApplicationServices();
    setSession(null);
    setGlobalResources(null);
  }
  const compatibilityKnowledgeNodes = useMemo(
    () => ready ? applicationServices.knowledgeRepository.getVisibleGraph(globalKnowledgeAccess).nodes : [],
    [ready, catalogRevision]
  );
  const workflowFocus = useMemo(() => workflowFocusFromState(location.state), [location.state]);
  const oauthWindowResult = useMemo(() => {
    const result = readMcpOAuthWindowResult(location.search);
    return result?.popup ? result : null;
  }, [location.search]);
  const notifiedOAuthRef = useRef(false);

  useEffect(() => {
    // The authorization window only needs to announce the callback result and
    // close; it must not hydrate authenticated product services or routes.
    if (typeof window !== "undefined" && isMcpOAuthPopupReturn(window.location.search)) {
      setReady(true);
      return;
    }
    try { retireLegacyWorkflowStorage(localStorage); } catch { /* Storage may be unavailable; no runtime reads old keys. */ }
    let active = true;
    const current = (epoch: number) => active && authEpoch.current === epoch;
    async function restore() {
      const epoch = authEpoch.current;
      try {
        const { data } = await supabaseClient.auth.getSession();
        if (!current(epoch)) return;
        const authSession = data.session;
        const owner = sessionViewOwner();
        if (owner && owner !== authSession?.user.id) {
          leaveAccount(!!authSession);
          return;
        }
        bindSessionView(authSession?.user.id ?? null);
        clearCourseEditorInputs(authSession?.user.id);
        // API requests carry the current Supabase session. Load the catalog
        // once under that identity so private paths never enter a guest cache.
        if (!authSession) {
          await hydratePublicApplicationServices();
          return;
        }
        const profile = await hydrateApplicationServices(authSession.user.id);
        if (current(epoch)) setSession(accountSession(authSession.user, profile));
      } catch (error) {
        if (!current(epoch)) return;
        console.error("Post-login application initialization failed", error);
        if (sessionViewOwner() && error instanceof ApiRequestError && error.status === 401) {
          resetAccount();
          await hydratePublicApplicationServices();
          if (current(epoch)) navigate("/login", { replace: true, state: authGateState(location) });
        } else {
          setStartupError("部分学习数据加载失败，请重试。");
        }
      } finally {
        if (current(epoch)) setReady(true);
      }
    }
    void restore();
    function leaveAccount(switched: boolean) {
      const epoch = ++authEpoch.current;
      resetAccount();
      if (switched || frontendDemo) {
        // Stop the protected route before it can remember the old account's
        // location as the next login destination. Keep the sample classroom.
        // A cross-tab switch still belongs to the other tab's SDK session.
        if (!switched) clearSavedResponseDrafts();
        setReady(false);
        active = false;
        window.location.replace(switched ? "/" : "/login");
        return;
      }
      rememberBrief();
      clearSavedResponseDrafts();
      void hydratePublicApplicationServices().catch(error => {
        if (!current(epoch)) return;
        console.error("Public catalog rehydration failed", error);
        setStartupError(publicCatalogFailure);
      }).finally(() => { if (current(epoch)) setReady(true); });
    }
    let checkAfterBroadcast: number | undefined;
    const { data } = supabaseClient.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      const owner = sessionViewOwner();
      if (event === "SIGNED_OUT") leaveAccount(false);
      else if (next && owner && owner !== next.user.id) leaveAccount(true);
      else if (next && owner === null && !localSignIn.current) {
        // Re-read outside the SDK callback, after its session lock is released.
        window.clearTimeout(checkAfterBroadcast);
        checkAfterBroadcast = window.setTimeout(resume, 0);
      }
    });
    // A suspended or restored tab can miss the SDK broadcast. Recheck the
    // actual session on return without disturbing guest forms or token refresh.
    function resume() {
      const owner = sessionViewOwner();
      if (!active || owner === undefined || localSignIn.current || document.hidden) return;
      const epoch = authEpoch.current;
      void supabaseClient.auth.getSession().then(({ data, error }) => {
        if (error || !current(epoch) || localSignIn.current || owner !== sessionViewOwner()) return;
        if (owner === null) {
          if (data.session) resumeGuest();
        } else if (data.session?.user.id !== owner) leaveAccount(!!data.session);
      }).catch(() => { /* Transient failures cannot establish a change of owner. */ });
    }
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      window.clearTimeout(checkAfterBroadcast);
      data.subscription.unsubscribe();
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const refresh = () => {
      void refreshBrowserPublication().then(changed => {
        if (active && changed) setCatalogRevision(value => value + 1);
      }).catch(() => { /* Existing release remains readable during a transient outage. */ });
    };
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [ready]);

  const assignmentContext = useMemo(
    () => routeWorkflowId && !oauthWindowResult ? resolveWorkflowAssignmentContext(applicationServices.courseRepository, routeWorkflowId, location.search, coursePreviewEnabled && browserWorkflow && !browserFirstRelease) : null,
    [location.search, routeWorkflowId, ready, oauthWindowResult]
  );
  useEffect(() => {
    if (!oauthWindowResult || typeof window === "undefined") return;
    if (!notifiedOAuthRef.current) {
      notifiedOAuthRef.current = true;
      // The notification is only a wake-up signal. The original tab verifies
      // the connection against the server catalog before changing any state.
      notifyMcpOAuthResult(oauthWindowResult);
      const clean = cleanMcpOAuthSearch(window.location.search);
      try { window.history.replaceState(window.history.state, "", `${window.location.pathname}${clean}${window.location.hash}`); } catch { /* URL cleanup is best effort. */ }
    }
    const closeTimer = window.setTimeout(() => {
      // Mobile tabs and iframe callbacks may refuse to close; the result screen remains.
      closeCurrentOAuthWindow();
    }, 1200);
    return () => window.clearTimeout(closeTimer);
  }, [oauthWindowResult]);
  useEffect(() => {
    if (!ready || oauthWindowResult) return;
    const params = new URLSearchParams(location.search);
    const outcome = params.get("mcpOAuth");
    if (!outcome) return;
    const ref = params.get("ref") ?? "";
    const message = params.get("message") ?? "";
    const toolCount = params.get("tools") ?? "";
    setGlobalResources({
      tab: "connected", focusRef: ref,
      notice: outcome === "success"
        ? `OAuth 授权完成${ref ? `：${ref}` : ""}${toolCount ? ` · 服务端返回 ${toolCount} 个工具` : ""}。连接已保存。`
        : outcome === "pending"
          ? `OAuth 已授权${ref ? `：${ref}` : ""}${toolCount ? ` · 服务端返回 ${toolCount} 个工具` : ""}。${message || "请明确选择允许使用的工具。"}`
          : `OAuth 连接未完成${message ? `：${message}` : ""}。可以重新尝试或改用 API Key。`,
    });
    const clean = cleanMcpOAuthSearch(location.search);
    navigate({ pathname: location.pathname, search: clean ? clean.slice(1) : "" }, { replace: true });
  }, [ready, location.pathname, location.search, navigate, oauthWindowResult]);

  async function logout() {
    await Promise.all([
      (applicationServices.learningProgressRepository as { flush?: () => Promise<unknown> }).flush?.()
    ]);
    if (!session || (await sessionForView())?.user.id !== session.userId) return;
    if (frontendDemo) {
      // SIGNED_OUT owns both session cleanup and navigation.
      await supabaseClient.auth.signOut({ scope: "local" });
      return;
    }
    await supabaseClient.auth.signOut();
    setSession(null);
    navigate("/", { replace: true });
  }

  async function signIn(input: { email: string; password: string }) {
    const start = authEpoch.current;
    localSignIn.current = true;
    const { data, error } = await supabaseClient.auth.signInWithPassword(input)
      .finally(() => { localSignIn.current = false; });
    if (authEpoch.current !== start) return;
    if (error || !data.session) {
      console.error("Authentication failed", error);
      const invalidCredentials = error?.code === "invalid_credentials" || error?.message === "Invalid login credentials";
      throw new Error(invalidCredentials ? "邮箱或密码错误，请检查后重试。" : "登录失败，请稍后重试。");
    }
    const epoch = ++authEpoch.current;
    try {
      bindSessionView(data.user.id);
      const profile = await hydrateApplicationServices(data.user.id);
      if (authEpoch.current !== epoch) return;
      setSession(accountSession(data.user, profile));
    } catch (initializationError) {
      if (authEpoch.current !== epoch) return;
      console.error("Post-login application initialization failed", initializationError);
      setStartupError("部分学习数据加载失败，请重试。");
      return;
    }
    const restore = interruptedBrief && location.state?.resumeLocalBrief === interruptedBrief.id;
    if (restore) setStartupError("");
    setInterruptedBrief(undefined);
    navigate(resolveAuthRedirect(location.state, data.user.id), { replace: true });
  }

  async function signUp(input: { name: string; email: string; password: string }) {
    localSignIn.current = true;
    const { data, error } = await supabaseClient.auth.signUp({ email: input.email, password: input.password, options: { data: { display_name: input.name } } })
      .finally(() => { localSignIn.current = false; });
    if (error) throw new Error(error.message);
    if (!data.session) return { confirmationRequired: true };
    await signIn({ email: input.email, password: input.password });
    return { confirmationRequired: false };
  }

  async function changePassword(input: { currentPassword: string; newPassword: string }) {
    if (!session || (await sessionForView())?.user.id !== session.userId) throw new Error("登录状态已失效，请重新登录。");
    // Re-verify the current password before allowing the update.
    const { error: verifyError } = await supabaseClient.auth.signInWithPassword({ email: session.email, password: input.currentPassword });
    if (verifyError) throw new Error("当前密码不正确，请重新输入。");
    await updatePassword(input.newPassword, "密码更新失败，请稍后重试。");
  }

  async function requestPasswordReset(email: string) {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });
    if (error) throw new Error("重置邮件发送失败，请稍后重试。");
  }

  async function updatePassword(newPassword: string, message = "密码更新失败，请重新申请重置邮件。") {
    if (!session || (await sessionForView())?.user.id !== session.userId) throw new Error("恢复会话已失效，请重新申请重置邮件。");
    const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
    if (error) throw new Error(message);
  }

  async function reloadArchiveData() {
    if (session) await hydrateApplicationServices(session.userId);
    else await hydratePublicApplicationServices();
  }

  async function retryStartup() {
    const epoch = ++authEpoch.current;
    setReady(false);
    setStartupError("");
    try {
      const { data } = await supabaseClient.auth.getSession();
      if (authEpoch.current !== epoch) return;
      const owner = sessionViewOwner();
      if (owner && data.session && owner !== data.session.user.id) {
        ++authEpoch.current;
        resetAccount();
        window.location.replace("/");
        return;
      }
      if (owner && !data.session) resetAccount();
      bindSessionView(data.session?.user.id ?? null);
      if (!data.session) {
        setSession(null);
        await hydratePublicApplicationServices();
        return;
      }
      const profile = await hydrateApplicationServices(data.session.user.id);
      if (authEpoch.current === epoch) setSession(accountSession(data.session.user, profile));
    } catch (error) {
      if (authEpoch.current !== epoch) return;
      console.error("Post-login application initialization retry failed", error);
      if (error instanceof ApiRequestError && error.status === 401) {
        resetAccount();
        await hydratePublicApplicationServices();
        if (authEpoch.current === epoch) navigate("/login", { replace: true, state: authGateState(location) });
      } else {
        setStartupError("部分学习数据加载失败，请重试。");
      }
    } finally {
      if (authEpoch.current === epoch) setReady(true);
    }
  }

  function protectedElement(element: ReactNode) {
    const state = resumeBrief ? {
      ...authGateState(location), resumeLocalBrief: interruptedBrief.id, resumeOwner: interruptedBrief.owner,
      notice: "创建草稿已暂停。请用原账号重新登录，可恢复本机简报并核对保存结果。",
    } : authGateState(location);
    return session ? element : <Navigate to="/login" replace state={state} />;
  }

  if (oauthWindowResult) {
    return <McpOAuthWindowResult
      result={oauthWindowResult}
      onClose={closeCurrentOAuthWindow}
      onReturn={() => { try { window.location.replace(`${window.location.pathname}${cleanMcpOAuthSearch(window.location.search)}${window.location.hash}`); } catch { /* leave the result visible */ } }}
    />;
  }

  const workQuery = new URLSearchParams(location.search);
  const submissionId = workQuery.get("submission");
  const review = workQuery.get("review") === "1";
  const launchActionRun = workQuery.get("actionRunId");
  const practicePoint = location.state?.practiceReturnPoint;
  const recordReturn = !assignmentContext && !submissionId && !review && typeof location.state?.returnTo === "string"
    && /^\/records\/?(?:[?#]|$)/.test(location.state.returnTo) ? location.state.returnTo : undefined;
  const libraryReturn = atlasEnabled && typeof practicePoint==="string" && practicePoint
    ? "/archive?"+new URLSearchParams({focus:"knowledge:"+practicePoint})
    : typeof location.state?.workflowLibraryReturn === "string" && /^\/works(?:\?|$)/.test(location.state.workflowLibraryReturn) ? location.state.workflowLibraryReturn : recordReturn ?? "/works";
  const fromRecords = recordReturn !== undefined && libraryReturn === recordReturn;
  const recordKey = fromRecords && typeof location.state?.recordKey === "string" ? location.state.recordKey : undefined;
  const workEditor = routeWorkflowId && session
    ? <WorkflowV2Route
      key={JSON.stringify([session.userId, routeWorkflowId, assignmentContext?.courseId, assignmentContext?.assignmentId, assignmentContext?.courseRevision, assignmentContext?.actionRunId])}
      ownerId={session.userId} workflowId={routeWorkflowId} navigation={null} focus={workflowFocus}
      backLabel={fromRecords ? "返回记录" : undefined}
      onBack={() => navigate(assignmentContext ? workflowAssignmentUrl(assignmentContext, launchActionRun) : libraryReturn,
        recordKey ? {state:{recordKey}} : undefined)}
      onOpen={(id) => navigate(`/works/${id}`, { state: fromRecords ? {returnTo: recordReturn, recordKey} : { workflowLibraryReturn: libraryReturn } })}
      onAssignmentRun={assignmentContext ? runId => navigate(workflowAssignmentUrl(assignmentContext, launchActionRun, runId)) : undefined}
      launchContext={assignmentContext ?? undefined} assistantProposal={applicationServices.preview?.assistantProposal ?? undefined}
    />
    : <NotFoundPage onHome={() => navigate("/")} onArchive={() => navigate("/archive")} />;

  const editor = routeWorkflowId && session && !assignmentContext ? <WorkWithLinks owner={session.userId} id={routeWorkflowId}>{workEditor}</WorkWithLinks> : workEditor;
  if (!ready) return <ConnectionScreen />;
  // An anonymous catalog failure must not strand an interrupted confirmation
  // before login. It still applies to any other guest page.
  const recovering = !session && interruptedBrief && (resumeBrief ||
    location.pathname === "/login" && location.state?.resumeLocalBrief === interruptedBrief.id);
  if (startupError && !(recovering && startupError === publicCatalogFailure))
    return <ConnectionScreen error={startupError} onRetry={() => void retryStartup()} />;

  return (
    <AuthProvider value={{ session, signIn, signUp, logout, changePassword, requestPasswordReset, updatePassword }}>
      <AppChrome session={session} onLogout={logout} onOpenResources={() => setGlobalResources({ tab: "market", focusRef: "", notice: "" })}>
        <AssistantRuntimeBoundary session={session}>
          <Suspense fallback={<main className="ef-connection" role="status">正在加载页面…</main>}>
            <Routes>
              <RouterRoute path="/login" element={session ? <Navigate to={resolveAuthRedirect(location.state, session.userId)} replace /> : <AuthPage mode="login" />} />
              <RouterRoute path="/register" element={session ? <Navigate to={resolveAuthRedirect(location.state, session.userId)} replace /> : <AuthPage mode="register" />} />
              <RouterRoute path="/forgot-password" element={session ? <Navigate to="/" replace /> : <ForgotPasswordPage enabled={passwordResetEnabled} />} />
              <RouterRoute path="/reset-password" element={<ResetPasswordPage enabled={passwordResetEnabled} />} />
              <RouterRoute path="/" element={session ? <LearningPage session={session} onLogout={logout} /> : <PublicHomePage />} />
              <RouterRoute path="/archive" element={!atlasEnabled ? <Navigate to="/" replace /> : <KnowledgeCompatibilityRoute nodes={compatibilityKnowledgeNodes}><ArchivePage session={session} onRetry={reloadArchiveData} /></KnowledgeCompatibilityRoute>} />
              <RouterRoute path="/learn/micro/:knowledgeId" element={<KnowledgeCompatibilityRoute nodes={compatibilityKnowledgeNodes}><MicroLearningExperience session={session} onLogout={logout} repository={applicationServices.microLearningRepository} /></KnowledgeCompatibilityRoute>} />
              <RouterRoute path="/works" element={protectedElement(session ? <WorkflowLibraryPage key={session.userId} userId={session.userId} learnerStateService={applicationServices.learnerStateService} onOpenWorkflow={(id, returnTo, focus) => navigate(`/works/${id}`, { state: { workflowLibraryReturn: returnTo, ...(focus ? { workflowFocus: focus } : {}) } })} versionPreviews={applicationServices.preview?.workflowVersions ?? []} /> : null)} />
              <RouterRoute path="/works/:workflowId" element={protectedElement(session && submissionId!==null
                ? <SubmittedWorkRoute key={session.userId+submissionId} owner={session.userId} submissionId={submissionId} teacher={review}/>
                : editor)} />
              <RouterRoute path="/courses" element={<LegacyRedirect />} />
              <RouterRoute path="/courses/" element={<LegacyRedirect />} />
              <RouterRoute path="/courses/create" element={protectedElement(session ? <CourseCreationWorkspacePage session={session} onLogout={logout} entryMode="learner" /> : null)} />
              <RouterRoute path="/teaching/courses/:courseId" element={session && canManageCourses(session)?<ClassCourseEditor owner={session.userId} key={session.userId}/>:protectedElement(<Navigate to="/" replace />)}/>
              <RouterRoute path="/classwork/:deliveryId/course" element={protectedElement(session ? <StudentCourse key={session.userId} session={session}/> : null)}/>
              <RouterRoute path="/classwork/:deliveryId" element={protectedElement(<SubmissionBookmark/>)}/>
              <RouterRoute path="/classwork" element={<Navigate to="/?panel=1" replace/>} />
              <RouterRoute path="/teaching/classes" element={!session ? protectedElement(null) : canManageCourses(session) ? <ClassesPage/> : <Navigate to="/" replace />} />
              <RouterRoute path="/teaching/submissions" element={!session ? protectedElement(null) : canManageCourses(session) ? <SubmissionsPage key={session.userId} owner={session.userId}/> : <Navigate to="/" replace />} />
              <RouterRoute path="/teaching/submissions/:submissionId" element={!session ? protectedElement(null) : canManageCourses(session) ? <LegacyTeacherSubmission owner={session.userId}/> : <Navigate to="/" replace />} />
              <RouterRoute path="/teaching/compare" element={!session ? protectedElement(null) : canManageCourses(session) ? <ComparePage key={session.userId}/> : <Navigate to="/" replace />} />
              <RouterRoute path="/teaching/create/blank" element={!session ? protectedElement(null) : canManageCourses(session) ? <ManualCourseCreationPage session={session} onLogout={logout}/> : <Navigate to="/" replace />} />
              <RouterRoute path="/teaching" element={!session ? protectedElement(null) : canManageCourses(session) ? <CourseManagementPage session={session} onLogout={logout} /> : <Navigate to="/" replace />} />
              <RouterRoute path="/teaching/create" element={!session ? protectedElement(null) : canManageCourses(session) ? <CourseCreationWorkspacePage session={session} onLogout={logout} entryMode="teacher" /> : <Navigate to="/" replace />} />
              <RouterRoute path="/course-management" element={<LegacyRedirect />} />
              <RouterRoute path="/courses/:courseId" element={<KnowledgeCompatibilityRoute nodes={compatibilityKnowledgeNodes}><CourseGraphPage session={session} onLogout={logout} microLearningProvider={applicationServices.microLearningRepository} /></KnowledgeCompatibilityRoute>} />
              <RouterRoute path="/courses/:courseId/assignments/:assignmentId" element={<AssignmentExperiencePage session={session} onLogout={logout} />} />
              <RouterRoute path="/courses/:courseId/materials/:materialId" element={<LessonPage session={session} onLogout={logout} />} />
              <RouterRoute path="/courses/:courseId/chapters/:chapterId" element={<CourseGraphPage session={session} onLogout={logout} microLearningProvider={applicationServices.microLearningRepository} />} />
              <RouterRoute path="/records" element={protectedElement(<RecordsPage key={session?.userId} owner={session?.userId} />)} />
              <RouterRoute path="/settings" element={protectedElement(session ? <SettingsPage session={session} preview={applicationServices.preview?.settings ?? EMPTY_SETTINGS_PREVIEW} onDisplayNameChange={(name) => setSession((previous) => previous ? { ...previous, name } : previous)} /> : null)} />
              <RouterRoute path="/settings/*" element={protectedElement(<Navigate to="/settings" replace />)} />
              <RouterRoute path="/admin" element={!session ? protectedElement(null) : canManageKnowledgeDomains(session) ? <AdminPage session={session} previewUsers={applicationServices.preview?.adminUsers ?? []} /> : <Navigate to="/" replace />} />
              <RouterRoute path="/admin/domains" element={<LegacyRedirect />} />
              <RouterRoute path="/system/*" element={<LegacyRedirect />} />
              <RouterRoute path="/tasks/*" element={protectedElement(<Navigate to="/" replace />)} />
              <RouterRoute path="/profile" element={protectedElement(<LegacyRedirect />)} />
              <RouterRoute path="/profile/*" element={protectedElement(<LegacyRedirect />)} />
              <RouterRoute path="/notifications/*" element={protectedElement(<Navigate to="/" replace />)} />
              <RouterRoute path="/messages/*" element={<Navigate to="/" replace />} />
              <RouterRoute path="/explore" element={<LegacyRedirect />} />
              <RouterRoute path="/workflows/*" element={<LegacyRedirect />} />
              <RouterRoute path="*" element={<NotFoundPage onHome={() => navigate("/")} onArchive={() => navigate("/archive")} />} />
            </Routes>
          </Suspense>
        </AssistantRuntimeBoundary>
      </AppChrome>
      {session && coursePreviewEnabled && !browserFirstRelease && <MicroSyncNotice key={session.userId} owner={session.userId} />}
      {session && browserPrivateCoursesUnavailable(session.userId) ? <aside
        className="ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-16"
        style={{ position: "fixed", right: "var(--sp-16)", bottom: "calc(var(--ef-mobile-nav-clearance) + var(--sp-40))", zIndex: 80, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-8)", padding: "var(--sp-12)", maxWidth: "calc(100% - var(--sp-32))" }}
        role="status">
        <span>私有课程暂时无法更新。</span>
        <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" disabled={retryingPrivateCourses} onClick={() => {
          setRetryingPrivateCourses(true);
          void retryBrowserPrivateCourses(session.userId).then(() => setCatalogRevision(value => value + 1))
            .catch(error => console.error("Private course retry failed", error)).finally(() => setRetryingPrivateCourses(false));
        }}>{retryingPrivateCourses ? "正在重试…" : "重试"}</button>
      </aside> : null}
      <GlobalResourceCenter view={globalResources} onClose={() => setGlobalResources(null)} onOpenReference={(workflowId) => navigate(`/works/${workflowId}`)} />
      <GlobalCommandPalette session={session} />
    </AuthProvider>
  );
}
