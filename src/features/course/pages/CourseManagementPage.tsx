import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import { TeachingCatalog } from "./TeachingCatalog";
import { BrowserEvaluation } from "@/features/learning/BrowserEvaluation";
import { browserAI } from "@/shared/browser/release";
import { CourseReadinessPanel } from "../authoring/CourseReadinessPanel";
import { CourseActivitySuggestions } from "./CourseActivitySuggestions";
import { CourseStandardBindings } from "./CourseStandardBindings";
import { PersonalGoalReview } from "./PersonalGoalReview";
import { Archive, BookOpen, Check, Rocket } from "lucide-react";
import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { useNavigate } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import type { CourseLifecycle } from "@/features/course/types";
import type { AssignmentSubmissionDetail, AssignmentSubmissionReview } from "@/features/learning/state/ApiLearnerStateService";
import { apiRequest } from "@/shared/api/apiClient";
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
  const lazySnapshot = Boolean(submission.attemptId && (queuedSnapshot || submission.hasInputs || submission.response?.attachmentSourceIds?.length));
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
    {detail?.inputs?.map(item=><details key={item.input} className="ef-teach-attachment">
      <summary>提交时引用 · {item.input} · v{item.version}</summary>
      <pre>{formatReviewValue(item.body.value)}</pre>
    </details>)}
    {detail?.attachments?.map(file => <details key={file.id} className="ef-teach-attachment">
      <summary>阅读提交附件 · {file.title}</summary>
      <details className="ef-teach-checksum"><summary>文件校验值</summary><code>{file.sha256}</code></details>
      <pre>{file.lines.map(line => line.text).join("\n")}</pre>
    </details>)}
    {snapshot ? <>
      <p>工作流 {snapshot.workflowId ?? "未知工作流"} · 定义哈希 {snapshot.definitionHash ?? "未记录"}</p>
      {!lazySnapshot || detail ? <>
        <strong>运行输出</strong>
        {snapshot.caseResults?.map(item=><details key={item.runId}><summary>{item.name} · v{item.revision}</summary><pre>{formatReviewValue(item.output)}</pre></details>)}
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
  const [standardOpen, setStandardOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | CourseLifecycle>("all");
  const [revision, setRevision] = useState(0);
  const [reviewCourse,setReviewCourse]=useState("");
  const [readinessDigest,setReadinessDigest]=useState("");
  const [lifecycleBusy, setLifecycleBusy] = useState("");
  const [lifecycleError, setLifecycleError] = useState<{ courseId: string; lifecycle: CourseLifecycle; message: string } | null>(null);
  const [submissions, setSubmissions] = useState<AssignmentSubmissionReview[]>([]);
  const [reviewError, setReviewError] = useState("");
  const [accepting, setAccepting] = useState("");
  const repository = applicationServices.courseRepository;
  const snapshot = repository.catalogSource === "snapshot";
  // Class drafts and editions are owned by the teaching catalog, not the learner projection.
  const courses = useMemo(() => snapshot ? [] : repository.listCourseRuntimes()
    .filter(({ course }) => !course.classScoped && course.courseType !== "personal" &&
      (!coursePreviewEnabled || !course.authorUserId || course.authorUserId===session.userId))
    .map((runtime) => ({ runtime, lifecycle: runtime.course.lifecycle ?? "published" })),
    [repository, revision, snapshot, session.userId]);
  const labels: Record<CourseLifecycle, string> = { draft: "草稿", published: "已发布", archived: "已归档" };

  async function loadSubmissions() {
    try {
      setReviewError("");
      const queue = snapshot
        ? await apiRequest<{ submissions: AssignmentSubmissionReview[] }>("/api/learning?scope=invited")
        : await applicationServices.learnerStateService.listAssignmentSubmissions();
      setSubmissions(queue.submissions);
    } catch (error) {
      console.error("Assignment review queue failed", error);
      setReviewError("验收队列加载失败，请重试。");
    }
  }

  useEffect(() => { void loadSubmissions(); }, []);

  function reflectLifecycle(courseId: string, lifecycle: CourseLifecycle) {
    repository.updateLifecycle(courseId, lifecycle);
    setRevision(value => value + 1);
  }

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
      reflectLifecycle(courseId, result.lifecycle ?? lifecycle);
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

  return <TeachingCatalog session={session} revision={revision} onLifecycle={reflectLifecycle}>
    {courses.length > 0 && <details className="ef-teach-review" onToggle={event => setStandardOpen(event.currentTarget.open)}>
      <summary>标准课程管理（{courses.length}）</summary>
      {standardOpen && <>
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

      </>}
    </details>}
    {reviewError && <div className="ef-teach-alert" role="alert">{reviewError}<button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" onClick={() => void loadSubmissions()}>重试</button></div>}
    {snapshot ? submissions.map(submission => (
      <details className="ef-teach-card" key={submission.attemptId}>
        <summary>{submission.learnerName} 邀请你评审《{submission.assignmentTitle}》</summary>
        <ReviewSubmissionDetails accountId={session.userId} submission={submission} load={async attemptId => (await applicationServices.learnerStateService.getAssignmentSubmissionReview(attemptId)).submission} />
        <PersonalGoalReview submission={submission} onSaved={loadSubmissions} />
      </details>
    )) : submissions.length > 0 && (
      <section className="ef-teach-review ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24" aria-labelledby="ef-teach-review-title">
        <header>
          <h2 id="ef-teach-review-title">动手任务验收与评审邀请</h2>
        </header>
        <div className="ef-teach-review-list">
          {submissions.map((submission) => {
            const runtime = runtimeById.get(submission.courseId);
            const assignment = runtime?.assignments.find((item) => item.id === submission.assignmentId);
            const key = `${submission.learnerUserId}:${submission.courseId}:${submission.assignmentId}:${submission.attemptId ?? "aggregate"}`;
            const status = assignmentStatusPresentation(submission.status);
            return <article key={key}>
              <div className="ef-teach-review-copy">
                <strong>{submission.assignmentTitle ?? assignment?.title ?? "动手任务"}</strong>
                <span>{runtime?.course.title ?? submission.courseTitle ?? "课程"} · {submission.learnerName}{submission.attemptNumber ? ` · 第 ${submission.attemptNumber} 次提交` : ""}</span>
                <ReviewSubmissionDetails accountId={session.userId} submission={submission} load={async (attemptId) => (await applicationServices.learnerStateService.getAssignmentSubmissionReview(attemptId)).submission} />
              </div>
              <Pill tone={status.tone}>{status.label}</Pill>
              {submission.termsChanged
                ? <div className="ef-teach-review-copy">
                    <strong>任务要求已更新</strong>
                    <span>原提交仅供查看，不能按新要求评阅。</span>
                    {submission.criteria?.length ? <details>
                      <summary>提交时的评分标准</summary>
                      <ol>{submission.criteria.map((item,index)=><li key={index}>{item.rubric}</li>)}</ol>
                    </details>:null}
                  </div>
                : (submission.status === "submitted" || submission.resultId) && submission.attemptId && submission.criteria?.length
                ? <PersonalGoalReview submission={submission} onSaved={loadSubmissions} />
                : submission.status === "submitted"
                ? <button type="button" className="ef-ui-btn ef-ui-btn--primary ef-ui-btn--32" disabled={accepting === key} onClick={() => void accept(submission)}>{accepting === key ? "正在验收…" : "通过验收"}</button>
                : <span className="ef-teach-accepted"><Check size={15} aria-hidden="true" />已验收</span>}
            </article>;
          })}
        </div>
      </section>
    )}
  </TeachingCatalog>;
}
