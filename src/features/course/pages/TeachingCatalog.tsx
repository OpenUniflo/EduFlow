import { useNewCourseText } from "./useNewCourseText";
import { X } from "lucide-react";
import type {CourseIssue} from "../runtime/courseAvailability";
import { pointLabel } from "../classroom/labels";
import { useEffect,useLayoutEffect,useRef, useState, type FormEvent, type ReactNode } from "react";
import { TeachingShelf, type CatalogCourse } from "./TeachingShelf";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/shared/ui/Button";

import { apiRequest,ApiRequestError } from "@/shared/api/apiClient";
import type {useClassData} from "../classroom/client";
import type { MockSession } from "@/features/auth/types";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import "./courseManagement.css";

const issueLabel:Record<CourseIssue["reason"],string>={
  curriculum:"缺少课程大纲",chapters:"还没有章节",lessons:"还没有课时",coverage:"课时尚未关联学习点",
};
export type TeachingList={
  issues?:CourseIssue[];
  courses:CatalogCourse[];learningPoints?:boolean;actor?:string;standardIds?:string[];
  maintenance?:{courseId:string;title:string;canEdit:boolean;expiresAt:string;remaining:number}[];
};
export function TeachingCatalog({
  session,
  children,
  result,
  onLifecycle,
}: {
  session: MockSession;
  children: ReactNode;
  result:ReturnType<typeof useClassData<TeachingList>>;
  onLifecycle(id: string, lifecycle: CatalogCourse["lifecycle"]): void;
}) {
  const [filter, setFilter] = useState("全部");
  const grants=result.data?.maintenance;
  const refresh=result.reload;
  useEffect(()=>{
    if(!grants?.length)return;
    const timer=window.setTimeout(refresh,Math.min(2147483647,...grants.map(item=>item.remaining)));
    return ()=>window.clearTimeout(timer);
  },[grants,refresh]);
  const draft=useNewCourseText(session.userId);
  const [discard,askDiscard]=useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<{
    kind: "copy" | "archive" | "restore";
    course: CatalogCourse;
  }>();
  const current=pending && result.data?.courses.find(c=>c.id===pending.course.id &&
    c.lifecycle===pending.course.lifecycle && c.revision===pending.course.revision);
  useLayoutEffect(()=>{
    if(pending && !current && result.data)confirmDialog.current?.close();
  },[pending,current,result.data]);
  function ask(
    course: CatalogCourse,
    kind: NonNullable<typeof pending>["kind"],
  ) {
    setError("");
    setPending({ course, kind });
    confirmDialog.current?.showModal();
  }
  const action =
    pending?.kind === "copy"
      ? "复制为草稿"
      : pending?.kind === "restore"
        ? "恢复课程"
        : "归档课程";
  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || busy || !current) return;
    const {kind}=pending;
    const course=current;
    setBusy(true);
    setError("");
    try {
      if (kind === "copy") {
        const response = await apiRequest<{ courseId: string }>(
          "/api/courses",
          {
            method: "POST",
            body: JSON.stringify({
              title: course.title.slice(0, 175) + " · 副本",
              targetOutcome: course.goal,
              copyFrom: course.id,
              classScoped: true,
            }),
          },
        );
        confirmDialog.current?.close();
        navigate("/teaching/courses/" + response.courseId, {state:{owner:session.userId,courseTitle:course.title+" · 副本"}});
      } else {
        const result = await apiRequest<Pick<CatalogCourse, "lifecycle">>("/api/courses", {
          method: "PATCH",
          body: JSON.stringify({
            courseId: course.id,
            lifecycle: kind === "restore" ? "draft" : "archived",
          }),
        });
        confirmDialog.current?.close();
        onLifecycle(course.id, result.lifecycle);
      }
    } catch (e) {
      if(e instanceof ApiRequestError && (e.status===403 || e.status===404))result.reload();
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function create() {
    askDiscard(false);
    setError("");
    dialog.current?.showModal();
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await apiRequest<{ courseId: string }>("/api/courses", {
        method: "POST",
        body: JSON.stringify({
          title: fields.get("title"),
          targetOutcome: fields.get("goal"),
          classScoped: true,
        }),
      });
      draft.clear();
      navigate("/teaching/courses/" + response.courseId, {state:{owner:session.userId,courseTitle:fields.get("title")}});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ef-teach-page ts-page">
      <div className="ef-teach-wrap">
        {!!grants?.length && <section className="ef-teach-review" aria-label="临时维护">
          <h2>临时维护</h2>
          {grants.map(item=><p key={item.courseId}>
            <Link to={"/teaching/courses/"+encodeURIComponent(item.courseId)}>{item.title}</Link>
            {" · "}{item.canEdit?"可修改课内文字":"只读"} · 有效至 <time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleString("zh-CN")}</time>
          </p>)}
        </section>}
        {!!result.data?.issues?.length && <section className="ef-teach-review" aria-label="发布内容待核对">
          <h2>发布内容待核对</h2>
          {result.data.issues.map(item=><p key={item.courseId}>
            <strong>{item.title}</strong> · {issueLabel[item.reason]}，学生暂时无法打开。
            {item.hasDraft ? <Link to={"/teaching/courses/"+encodeURIComponent(item.courseId)}>打开已有草稿修复</Link>
              : "没有可恢复的草稿，请联系课程管理员核对原版。"}
          </p>)}
        </section>}
        <TeachingShelf
          owner={session.userId}
          filter={filter}
          setFilter={setFilter}
          courses={result.data?.courses}
          create={create}
          copy={(c) => ask(c, "copy")}
          archive={(c) =>
            ask(c, c.lifecycle === "archived" ? "restore" : "archive")
          }
          busy={busy}
        />
        {!result.data && <p role="status">{result.error ?? "正在读取课程…"}</p>}
        {children}
        <dialog
          ref={confirmDialog}
          className="ef-course-create"
          aria-labelledby="course-action"
          onClose={() => {
            setPending(undefined);
            setError("");
          }}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
        >
          <form onSubmit={apply}>
            <h2 id="course-action">{action}</h2>
            <strong>{current?.title ?? "正在核对课程权限…"}</strong>
            <p>
              {pending?.kind === "copy"
                ? `复制章节、${pointLabel}和任务，生成独立草稿。班级关联和学生记录仅保留在原课程中。`
                : pending?.kind === "restore"
                  ? result.data?.learningPoints && pending.course.class_scoped
                    ? "恢复后课程为草稿。需要重新发布到班级，学生才能继续学习。"
                    : "课程会作为草稿回到「我的课程」，可继续编辑。"
                  : result.data?.learningPoints && pending?.course.class_scoped
                    ? "归档后，各班学生将不能继续阅读课程或提交任务。已有提交和反馈会保留。"
                    : "课程将移到「已归档」。已有的班级提交仍可查看，之后可以恢复课程。"}
            </p>
            {error && <p role="alert">{error}</p>}
            <footer>
              <Button disabled={busy} onClick={() => confirmDialog.current?.close()}>
                取消
              </Button>
              <Button type="submit" variant="primary" loading={busy} disabled={!current}>
                {busy ? "处理中…" : action}
              </Button>
            </footer>
          </form>
        </dialog>
        <dialog
          ref={dialog}
          className="ef-course-create"
          aria-labelledby="course-create-title"
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
        >
          <form onSubmit={save} onChange={()=>askDiscard(false)}>
            <header className="ef-create-heading">
              <h2 id="course-create-title">创建课程</h2>
              <Button className="ef-create-close" variant="ghost" size="32" aria-label="关闭创建课程"
                disabled={busy} onClick={() => dialog.current?.close()}><X size={18} /></Button>
            </header>
            <label>
              课程名称
              <input name="title" value={draft.text.title} onChange={e=>draft.change({title:e.target.value})} required maxLength={180} autoFocus />
            </label>
            <label>
              课程目标
              <textarea name="goal" value={draft.text.goal} onChange={e=>draft.change({goal:e.target.value})} required rows={3} />
            </label>
            {(draft.text.title||draft.text.goal||draft.text.description) && <small>
              本标签页暂存 1 小时。{discard ? <>
                <button type="button" disabled={busy} onClick={()=>askDiscard(false)}>保留</button>
                <button type="button" disabled={busy} onClick={()=>{draft.clear();askDiscard(false);}}>确认清空</button>
              </> : <button type="button" disabled={busy} onClick={()=>askDiscard(true)}>清空暂存</button>}
            </small>}
            {error && <p role="alert">{error}</p>}
            <footer>
              {!busy && <><Link to="/teaching/create">辅助建课</Link><Link to="/teaching/create/blank">空白建课</Link></>}
              <Button disabled={busy} onClick={() => dialog.current?.close()}>
                取消
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                {busy ? "正在创建…" : "创建课程"}
              </Button>
            </footer>
          </form>
        </dialog>
      </div>
      <EduFlowAssistant
        context={{
          workspace: "teaching",
          experienceMode: "design",
          userRole: session.role,
          capabilities: session.capabilities,
        }}
        contextLabel="我的课程"
      >
        <div className="course-design-assistant-actions">
          <Button size="32" onClick={create}>创建课程</Button>
          <Button size="32" onClick={() => setFilter("草稿")}>查看草稿</Button>
          <Button size="32" onClick={() => setFilter("已发布")}>查看已发布</Button>
        </div>
      </EduFlowAssistant>
    </main>
  );
}
