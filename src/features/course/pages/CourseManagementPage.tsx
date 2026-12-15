import { TeachingCatalog } from "./TeachingCatalog";
import { BrowserEvaluation } from "@/features/learning/BrowserEvaluation";
import { browserAI, browserFirstRelease } from "@/shared/browser/release";
import { CourseReadinessPanel } from "../authoring/CourseReadinessPanel";
import { CourseActivitySuggestions } from "./CourseActivitySuggestions";
import { CourseStandardBindings } from "./CourseStandardBindings";
import { PersonalGoalReview } from "./PersonalGoalReview";
import { Archive, BookOpen, Check, Plus, Rocket } from "lucide-react";
import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { useNavigate } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import type { CourseLifecycle } from "@/features/course/types";
import type { AssignmentSubmissionDetail, AssignmentSubmissionReview } from "@/features/learning/state/ApiLearnerStateService";
import { apiRequest } from "@/shared/api/apiClient";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import { assignmentStatusPresentation } from "@/shared/learning/assignmentPresentation";
import { FrozenRunResult } from "@/features/workflow/editor/v2/RunOutput";
import { Pill } from "@/shared/ui/Pill";
import "./courseManagement.css";

type SubmissionSnapshot = NonNullable<Extract<AssignmentSubmissionDetail["response"], { kind: "workflow" }>["workflowSnapshot"]>;

function formatReviewValue(value: unknown) {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function FrozenReferenceDetails({ reference }: {
  reference: NonNullable<SubmissionSnapshot["references"]>[number];
}) {
  return <li>
    <details>
      <summary>{reference.name} · 版本 {reference.revision} · 环境 {reference.environmentRef}</summary>
      <p>工作流 {reference.workflowId} · 定义哈希 {reference.definitionHash}</p>
      <pre>{formatReviewValue(reference.definition)}</pre>
    </details>
  </li>;
}

function ReviewSubmissionDetails({ submission, load, accountId }: {
  accountId: string;
  submission: AssignmentSubmissionReview;
  load(attemptId: string): Promise<AssignmentSubmissionDetail>;
}) {
  const [detail, setDetail] = useState<AssignmentSubmissionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const queuedSnapshot = submission.response?.kind === "workflow" ? submission.response.workflowSnapshot : undefined;
  const lazySnapshot = Boolean(submission.attemptId && (queuedSnapshot || submission.response?.attachmentSourceIds?.length));
  const snapshot: SubmissionSnapshot | undefined = (detail?.response.kind === "workflow" ? detail.response.workflowSnapshot : undefined) ?? queuedSnapshot;
  const response = detail?.response ?? submission.response;

  async function loadDetail() {
    if (!submission.attemptId || loading) return;
    setLoading(true);
    setError("");
    try {
      setDetail(await load(submission.attemptId));
    } catch (loadError) {
      console.error("Assignment frozen submission lookup failed", loadError);
      setError("冻结提交读取失败，请重试。");
    } finally {
      setLoading(false);
    }
  }

  function handleToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.open || !lazySnapshot || detail || loading || error) return;
    void loadDetail();
  }

  if (!submission.response) return null;
  return <details onToggle={handleToggle}>
    <summary>{queuedSnapshot ? "查看冻结版本与完整输出" : "查看本次提交"}</summary>
    {snapshot ? <p><strong>{snapshot.name ?? "工作流"}</strong> · 冻结版本 v{snapshot.revision ?? "?"}{snapshot.origin === "browser" ? " · 学生提供的本机运行快照" : ""}</p> : null}
    {lazySnapshot && loading ? <p role="status">正在读取冻结提交…</p> : null}
    {lazySnapshot && error ? <div className="ef-teach-alert" role="alert">
      {error}
      <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => void loadDetail()}>重试</button>
    </div> : null}
    {detail?.attachments?.map(file => <details key={file.id} className="ef-teach-attachment">
      <summary>阅读提交附件 · {file.title}</summary>
      <details className="ef-teach-checksum"><summary>文件校验值</summary><code>{file.sha256}</code></details>
      <pre>{file.lines.map(line => line.text).join("\n")}</pre>
    </details>)}
    {snapshot ? <>
      <p>工作流 {snapshot.workflowId ?? "未知工作流"} · 定义哈希 {snapshot.definitionHash ?? "未记录"}</p>
      {!lazySnapshot || detail ? <>
        <strong>运行输出</strong>
        {snapshot.resultPresentation ? <FrozenRunResult snapshot={snapshot}/> : null}
        {snapshot.output === undefined ? <p>本次提交没有保存运行输出。</p> : snapshot.resultPresentation
          ? <details><summary>原始输出 JSON</summary><pre>{formatReviewValue(snapshot.output)}</pre></details>
          : <pre>{formatReviewValue(snapshot.output)}</pre>}
        <strong>冻结定义</strong>
        {snapshot.definition === undefined ? <p>本次提交没有保存冻结定义。</p> : <pre>{formatReviewValue(snapshot.definition)}</pre>}
        {snapshot.references?.length ? <>
          <strong>固定版本子流程（{snapshot.references.length}）</strong>
          <ul className="ef-teach-frozen-references">{snapshot.references.map((reference) => <FrozenReferenceDetails
            key={`${reference.workflowId}:${reference.revision}:${reference.environmentRef}`}
            reference={reference}
          />)}</ul>
        </> : null}
      </> : null}
    </> : response?.kind === "answer" ? <p className="ef-teach-answer">{response.text}</p> : response ? <pre>{JSON.stringify(response, null, 2)}</pre> : null}
    {browserAI && response ? <BrowserEvaluation accountId={accountId} contextId={`review:${submission.attemptId}`}
      title="提交内容反馈" criteria={submission.criteria?.map(item => item.rubric)}
      submission={JSON.stringify({ response, attachments: detail?.attachments?.map(file => file.lines.map(line => line.text).join("\n")) })} /> : null}
  </details>;
}

export function CourseManagementPage({ session }: { session: MockSession; onLogout(): void }) {
  return <TeachingTools key={session.userId} session={session} />;
}

function TeachingTools({ session }: { session: MockSession }) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<"all" | CourseLifecycle>("all");
  const [revision, setRevision] = useState(0);
  const [reviewCourse,setReviewCourse]=useState("");
  const [readinessDigest,setReadinessDigest]=useState("");
  const [lifecycleBusy, setLifecycleBusy] = useState("");
  const [lifecycleError, setLifecycleError] = useState<{ courseId: string; lifecycle: CourseLifecycle; message: string } | null>(null);
  const [submissions, setSubmissions] = useState<AssignmentSubmissionReview[]>([]);
  const [reviewError, setReviewError] = useState("");
  const [accepting, setAccepting] = useState("");
  const courses = useMemo(() => browserFirstRelease ? [] : applicationServices.courseRepository.listCourseRuntimes().map((runtime) => ({
    runtime,
    lifecycle: runtime.course.lifecycle ?? "published",
  })), [revision]);
  const labels: Record<CourseLifecycle, string> = { draft: "草稿", published: "已发布", archived: "已归档" };

  async function loadSubmissions() {
    try {
      setReviewError("");
      const queue = browserFirstRelease
        ? await apiRequest<{ submissions: AssignmentSubmissionReview[] }>("/api/learning?scope=invited")
        : await applicationServices.learnerStateService.listAssignmentSubmissions();
      setSubmissions(queue.submissions);
    } catch (error) {
      console.error("Assignment review queue failed", error);
      setReviewError("验收队列加载失败，请重试。");
    }
  }

  useEffect(() => { void loadSubmissions(); }, []);

  async function setLifecycle(courseId: string, lifecycle: CourseLifecycle) {
    if (lifecycleBusy) return;
    setLifecycleBusy(courseId);
    setLifecycleError(null);
    try {
      const result = await apiRequest<{ courseId: string; lifecycle: CourseLifecycle }>("/api/courses", {
        method: "PATCH",
        body: JSON.stringify({ courseId, lifecycle, readinessDigest }),
      });
      // The repository is hydrated for the page lifetime; apply the server
      // result to its shared projection so navigating away and back is stable.
      applicationServices.courseRepository.updateLifecycle(courseId, result.lifecycle ?? lifecycle);
      setRevision((value) => value + 1);
    } catch (error) {
      setLifecycleError({
        courseId,
        lifecycle,
        message: error instanceof Error && error.message ? error.message : "课程状态更新失败，请重试。",
      });
    } finally {
      setLifecycleBusy("");
    }
  }

  async function accept(submission: AssignmentSubmissionReview) {
    const key = `${submission.learnerUserId}:${submission.courseId}:${submission.assignmentId}:${submission.attemptId ?? "aggregate"}`;
    setAccepting(key);
    try {
      await applicationServices.learnerStateService.acceptAssignment(submission.courseId, submission.assignmentId, submission.learnerUserId, submission.attemptId);
      await loadSubmissions();
    } catch (error) {
      console.error("Assignment acceptance failed", error);
      setReviewError("验收失败；只有待验收的提交可以通过。");
    } finally {
      setAccepting("");
    }
  }

  const visible = courses.filter((item) => filter === "all" || item.lifecycle === filter);
  const runtimeById = new Map(courses.map(({ runtime }) => [runtime.course.id, runtime]));

  if (browserFirstRelease) {
    return <TeachingCatalog session={session}>
      {reviewError && <div role="alert" className="ef-teach-alert">
        评审邀请读取失败。<button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => void loadSubmissions()}>重试</button>
      </div>}
      {submissions.map(submission => (
        <details className="ef-teach-card" key={submission.attemptId}>
          <summary>{submission.learnerName} 邀请你评审《{submission.assignmentTitle}》</summary>
          <ReviewSubmissionDetails accountId={session.userId} submission={submission} load={async attemptId => (await applicationServices.learnerStateService.getAssignmentSubmissionReview(attemptId)).submission} />
          <PersonalGoalReview submission={submission} onSaved={loadSubmissions} />
        </details>
      ))}
    </TeachingCatalog>;
  }

  return <main className="ef-teach-page">
    <div className="ef-teach-wrap">
      <header className="ef-teach-head">
        <div>
          <p className="ef-eyebrow">教学空间</p>
          <h1>教学管理</h1>
        </div>
        <div className="ef-teach-filters">
            <button className="ef-ui-btn ef-ui-btn--secondary" onClick={()=>navigate("/teaching/classes")}>班级管理</button>
            <button className="ef-ui-btn ef-ui-btn--secondary" onClick={()=>navigate("/teaching/submissions")}>班级提交</button>
            <button className="ef-ui-btn ef-ui-btn--secondary" onClick={()=>navigate("/teaching/create")}>辅助建课</button>
            <button className="ef-ui-btn ef-ui-btn--primary" onClick={()=>navigate("/teaching/create/blank")}><Plus size={17}/>创建课程</button>
        </div>
      </header>
      <nav className="ef-teach-filters" aria-label="按课程状态筛选">
        {(["all", "draft", "published", "archived"] as const).map((value) => <button
          key={value}
          type="button"
          className="ef-ui-chip"
          aria-pressed={filter === value}
          onClick={() => setFilter(value)}
        >{value === "all" ? "全部" : labels[value]}</button>)}
      </nav>

      <section className="ef-teach-grid" aria-label="课程列表">
        {visible.map(({ runtime, lifecycle }) => <article className="ef-teach-card ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24" key={runtime.course.id}>
          <div className="ef-teach-card-head">
            <Pill tone={lifecycle === "published" ? "ok" : lifecycle === "draft" ? "warn" : "quiet"}>{labels[lifecycle]}</Pill>
            <span>{runtime.chapters.length} 个章节</span>
          </div>
          <h2>{runtime.course.title}</h2>
          <p>{runtime.course.description}</p>
          <dl className="ef-teach-meta">
            <div><dt>知识点</dt><dd>{new Set(runtime.curriculumCoverages.map((coverage) => coverage.nodeId)).size}</dd></div>
            <div><dt>动手任务</dt><dd>{runtime.assignments.length}</dd></div>
          </dl>
          <button type="button" onClick={()=>{setReadinessDigest("");setReviewCourse(reviewCourse===runtime.course.id?"":runtime.course.id);}}>核对教学与独立检查</button>
          {reviewCourse===runtime.course.id && <CourseReadinessPanel courseId={runtime.course.id} onReview={setReadinessDigest}/>}
          {lifecycle === "published" && <CourseActivitySuggestions courseId={runtime.course.id} />}
          <CourseStandardBindings courseId={runtime.course.id} assignments={runtime.assignments} />
          <div className="ef-teach-actions">
            <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => navigate(`/courses/${runtime.course.id}?experience=design`)}><BookOpen size={15} aria-hidden="true" />设计课程</button>
            {lifecycle === "draft" ? <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" disabled={lifecycleBusy === runtime.course.id} onClick={() => {if(reviewCourse===runtime.course.id && readinessDigest)void setLifecycle(runtime.course.id,"published");else {setReadinessDigest("");setReviewCourse(runtime.course.id);}}}><Rocket size={15} aria-hidden="true" />{lifecycleBusy === runtime.course.id ? "更新中…" : "发布"}</button>
              : lifecycle !== "archived" ? <button type="button" className="ef-ui-btn ef-ui-btn--ghost ef-ui-btn--32" disabled={lifecycleBusy === runtime.course.id} onClick={() => void setLifecycle(runtime.course.id, "archived")}><Archive size={15} aria-hidden="true" />{lifecycleBusy === runtime.course.id ? "归档中…" : "归档"}</button> : null}
          </div>
          {lifecycleError?.courseId === runtime.course.id ? <div className="ef-teach-alert" role="alert">
            状态更新失败：{lifecycleError.message}
            <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" disabled={Boolean(lifecycleBusy)} onClick={() => void setLifecycle(lifecycleError.courseId, lifecycleError.lifecycle)}>重试</button>
          </div> : null}
        </article>)}
        {!visible.length ? <div className="ef-teach-empty" role="status">
          <BookOpen size={22} aria-hidden="true" />
          <strong>{filter === "all" ? "还没有课程" : `没有${filter === "draft" ? "草稿" : filter === "published" ? "已发布" : "已归档"}课程`}</strong>
          <p>{filter === "all" ? "创建第一门课程后，它会出现在这里。" : "切换筛选条件，或创建一门新课程。"}</p>
        </div> : null}
      </section>

      <section className="ef-teach-review ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24" aria-labelledby="ef-teach-review-title">
        <header>
          <div>
            <p className="ef-eyebrow">手动验收</p>
            <h2 id="ef-teach-review-title">动手任务验收</h2>
            <p>只允许教师验收学员已提交的动手任务；提交不会自动变成通过或掌握。</p>
          </div>
        </header>
        {reviewError ? <div className="ef-teach-alert" role="alert">{reviewError}<button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => void loadSubmissions()}>重试</button></div> : null}
        <div className="ef-teach-review-list">
          {submissions.map((submission) => {
            const runtime = runtimeById.get(submission.courseId);
            const assignment = runtime?.assignments.find((item) => item.id === submission.assignmentId);
            const key = `${submission.learnerUserId}:${submission.courseId}:${submission.assignmentId}:${submission.attemptId ?? "aggregate"}`;
            const status = assignmentStatusPresentation(submission.status);
            return <article key={key}>
              <div className="ef-teach-review-copy">
                <strong>{assignment?.title ?? submission.assignmentTitle ?? "动手任务"}</strong>
                <span>{runtime?.course.title ?? submission.courseTitle ?? "课程"} · {submission.learnerName}{submission.attemptNumber ? ` · 第 ${submission.attemptNumber} 次提交` : ""}</span>
                <ReviewSubmissionDetails accountId={session.userId} submission={submission} load={async (attemptId) => (await applicationServices.learnerStateService.getAssignmentSubmissionReview(attemptId)).submission} />
              </div>
              <Pill tone={status.tone}>{status.label}</Pill>
              {(submission.status === "submitted" || submission.resultId) && submission.attemptId && submission.criteria?.length
                ? <PersonalGoalReview submission={submission} onSaved={loadSubmissions} />
                : submission.status === "submitted"
                ? <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" disabled={accepting === key} onClick={() => void accept(submission)}>{accepting === key ? "正在验收…" : "通过验收"}</button>
                : <span className="ef-teach-accepted"><Check size={15} aria-hidden="true" />已验收</span>}
            </article>;
          })}
          {!submissions.length && !reviewError ? <div className="ef-teach-empty" role="status">
            <Check size={22} aria-hidden="true" />
            <strong>当前没有待验收的提交</strong>
            <p>学员提交动手任务后，会在这里等待验收。</p>
          </div> : null}
        </div>
      </section>
    </div>
    <EduFlowAssistant context={{ workspace: "teaching", experienceMode: "design", userRole: session.role, capabilities: session.capabilities }} contextLabel="课程资产">
      <div className="course-design-assistant-actions">
        <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => navigate("/teaching/create")}>创建课程</button>
        <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => setFilter("draft")}>查看草稿</button>
        <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => setFilter("published")}>查看已发布</button>
      </div>
      <p className="assistant-plain-response">课程生命周期由数据库保存；预览不会改变已发布的学习内容。</p>
    </EduFlowAssistant>
  </main>;
}
