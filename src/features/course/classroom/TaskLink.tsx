import { usePracticeConfirmation } from "../practice/PracticeConfirmDialog";
import {deliveryActions,startDelivery} from "./practiceCommands";
import { practiceLabel } from "./labels";
import { WorkflowWorkspace } from "@/features/workflow/editor/v2/WorkflowWorkspace";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Link2, ChevronDown } from "lucide-react";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { browserWorkflow } from "@/shared/browser/release";
import "./classroom.css";
import { Modal } from "./RatingStudio";
import { classAccessDenied, classRequest } from "./client";
import { inspectWork, category, type Progress } from "./taskReview";
import { currentTasks, roundLabel, studentTaskStatus } from "./studentCourseTasks";
import type { StudentDelivery, PracticeDelivery } from "./model";
type LinkMap = Record<string, { id: string; title: string; preset?: boolean }>;
export async function linkWork(owner: string, d: PracticeDelivery, id?: string, preset = false) {
  await updateAccountData<Progress>(owner, category(d), (old) => ({
    ...old,
    history: old?.history ?? [],
    workflowId: id,
    requestId: undefined,
  }));
  await updateAccountData<LinkMap>(owner, "practice-links", (old) => {
    const links = { ...old };
    if (id) links[d.id] = { id, title: d.task.title, preset: preset || (old?.[d.id]?.id === id && old[d.id].preset) };
    else delete links[d.id];
    return links;
  });
}
export function TaskLink({
  owner,
  id,
  current,
  name,
  disabled,
}: {
  owner: string;
  id: string;
  current?: string;
  name?: string;
  disabled?: boolean;
}) {
  const {ask,dialog}=usePracticeConfirmation();
  const [links, set] = useState<LinkMap>({});
  const [list, show] =
    useState<StudentDelivery[]>();
  const [error, fail] = useState("");
  const [busy, lock] = useState(false);
  const nav = useNavigate();
  useEffect(() => {
    void readAccountData<LinkMap>(owner, "practice-links").then((x) => set(x ?? {}));
  }, [owner, id]);
  const related = Object.entries(links).filter(([, v]) => v.id === id);
  async function open() {
    fail("");
    lock(true);
    try {
      show(
        currentTasks((await classRequest<{ deliveries: StudentDelivery[] }>("mine")).deliveries).filter(
          (item) => item.assessed
        )
      );
    } catch {
      show([]);
      fail("任务列表读取失败，请重试。");
    } finally {
      lock(false);
    }
  }
  async function switchTo(delivery: string, unlink = false) {
    fail("");
    lock(true);
    try {
      const d = await classRequest<PracticeDelivery>("delivery", { id: delivery });
      if (deliveryActions(d).viewOnly) {
        show(undefined);
        nav("/classwork/"+d.id+"/course?task="+d.id);
        return;
      }
      if (!(d.task.guidance??d.task.rubric)) throw Error(`该任务使用原有提交流程，请从${practiceLabel}进入。`);
      if (!unlink) {
        if (d.blocked) throw Error(d.blocked);
        await inspectWork(d.task, id);
        if (
          links[d.id] &&
          links[d.id].id !== id &&
          !await ask("原报告仍可在历史中查看。")
        )
          return;
        await startDelivery(d);
      }
      await linkWork(owner, d, unlink ? undefined : id);
      if (unlink) {
        set((old) => {
          const next = { ...old };
          delete next[d.id];
          return next;
        });
        if (current === delivery) nav("/works/" + id);
      } else nav("/classwork/" + d.id + "/course?task=" + d.id + "&canvas=1");
      show(undefined);
    } catch (e) {
      if (classAccessDenied(e)) show(items=>items?.filter(item=>item.id!==delivery));
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      {dialog}
      <button
        className="wf-link-task"
        onClick={open}
        aria-label={name ? "关联任务 · " + name : "关联任务"}
        disabled={disabled || busy}
        title={disabled ? "请先保存当前修改并完成运行" :
          name || "选择评估任务"}
      >
        <Link2 size={15}/>
        <span>{name || "关联任务" + (related.length ? " · " + related.length : "")}</span>
        <ChevronDown size={14}/>
      </button>
      {list && (
        <Modal title="关联任务" close={() => show(undefined)}>
          <small>同一作品可用于多项任务，各自保留运行记录。自定义调试不计入任务。</small>
          {list.map((item) => (
            <div className="rf-line" key={item.id}>
              <div>
                <b>{item.choiceLabel ?? item.title}</b>
                <p>
                  {item.courseTitle} · {item.className} · {roundLabel(item)} · {studentTaskStatus(item)}
                </p>
              </div>
              <div className="rf-row">
                {(!item.latest || item.latest.status === "needs_revision") && links[item.id]?.id === id && (
                  <button disabled={busy} onClick={() => void switchTo(item.id, true)}>
                    解除关联
                  </button>
                )}
                <button
                  className="rf-soft"
                  disabled={busy || item.id === current}
                  onClick={() => void switchTo(item.id)}
                >
                  {item.id === current ? "当前任务" : item.latest && item.latest.status !== "needs_revision" ? "查看任务" : links[item.id]?.id === id ? "切换任务" : "关联并打开"}
                </button>
              </div>
            </div>
          ))}
          {!list.length && !error && <p>暂无可关联的班级任务</p>}
          {error && <p role="alert">{error}</p>}
        </Modal>
      )}
    </>
  );
}
export function WorkWithLinks({ owner, id, children }: { owner: string; id: string; children: ReactNode }) {
  return browserWorkflow ? (
    <WorkflowWorkspace.Provider value={{
      link: disabled => <TaskLink owner={owner} id={id} disabled={disabled} />,
      badge: <span className="wf-context-caption">自定义调试 · 不计入任务</span>
    }}>
      {children}
    </WorkflowWorkspace.Provider>
  ) : (
    children
  );
}
