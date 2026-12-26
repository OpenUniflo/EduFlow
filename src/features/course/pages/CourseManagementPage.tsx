import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import { TeachingCatalog } from "./TeachingCatalog";
import {useClassData} from "../classroom/client";
import {AuthoringClosed} from "../authoring/AuthoringAccess";
import type {CatalogCourse} from "./TeachingShelf";
import { CourseReadinessPanel } from "../authoring/CourseReadinessPanel";
import { CourseActivitySuggestions } from "./CourseActivitySuggestions";
import { CourseStandardBindings } from "./CourseStandardBindings";
import { Archive, BookOpen, Rocket } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { applicationServices } from "@/app/services/applicationServices";
import type { MockSession } from "@/features/auth/types";
import type { CourseLifecycle } from "@/features/course/types";
import { apiRequest } from "@/shared/api/apiClient";
import { Pill } from "@/shared/ui/Pill";
import "./courseManagement.css";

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
  const shelf=useClassData<{courses:CatalogCourse[];actor?:string;standardIds?:string[];learningPoints?:boolean}>(
    "owned-courses",{scope:"management"},revision,true,session.userId);
  const repository = applicationServices.courseRepository;
  const snapshot = repository.catalogSource === "snapshot";
  // Class drafts and editions are owned by the teaching catalog, not the learner projection.
  const courses = useMemo(() => {
    const managed=new Set(shelf.data?.standardIds??shelf.data?.courses.map(c=>c.id));
    return snapshot ? [] : repository.listCourseRuntimes().filter(({course})=>managed.has(course.id))
    .filter(({ course }) => !course.classScoped && course.courseType !== "personal" &&
      (!coursePreviewEnabled || !course.authorUserId || course.authorUserId===session.userId))
    .map((runtime) => ({ runtime, lifecycle: runtime.course.lifecycle ?? "published" }));
    },[repository, shelf.data, snapshot, session.userId]);
  const labels: Record<CourseLifecycle, string> = { draft: "草稿", published: "已发布", archived: "已归档" };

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

  const visible = courses.filter((item) => filter === "all" || item.lifecycle === filter);
  if(shelf.status===403 || shelf.status===404 || (shelf.data?.actor && shelf.data.actor!==session.userId))
    return <AuthoringClosed roleLost/>;
  return <TeachingCatalog session={session} result={shelf} onLifecycle={reflectLifecycle}>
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
            <div><dt>学习点</dt><dd>{new Set(runtime.curriculumCoverages.map((coverage) => coverage.nodeId)).size}</dd></div>
            <div><dt>实践任务</dt><dd>{runtime.assignments.length}</dd></div>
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
    <section className="ef-teach-review">
      <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32"
        onClick={()=>navigate("/teaching/submissions?source=platform")}>平台课程验收与评审邀请</button>
    </section>
  </TeachingCatalog>;
}
