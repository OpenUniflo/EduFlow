import { useEffect, useState } from "react";
import { Check, NotebookPen, Save } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import { PreviewBadge } from "@/shared/ui/PreviewBadge";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import { AnswerFields } from "./AnswerFields";
import { TaskBrief } from "./PublishPanel";
import { PracticeLocation } from "./TaskRound";
import type { PrivatePractice } from "./practicePreviewContext";
import "./classroom.css";

/** Only for an explicit sample placement without a delivery. Formal work
 * always goes through the existing assignment editor or StudentTask. */
export default function PracticePreview({ practice, position, className, close, blocked, panel }: {
  practice: PrivatePractice | Pick<PrivatePractice, "task">;
  position?: string | string[];
  className?: string;
  blocked?: string;
  close: () => void;
  panel?: boolean;
}) {
  const { task } = practice;
  const editor = "save" in practice ? practice : undefined;
  const [saved, setSaved] = useState(() => editor?.read());
  const [draft, setDraft] = useState(() => saved ?? { note: "", link: "" });
  const changed = draft.note !== (saved?.note ?? "") || draft.link !== (saved?.link ?? "");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (panel) return;
    function key(event: KeyboardEvent) {
      if (!event.repeat && shouldHandleShellEscape(event)) {
        event.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, panel]);

  const Container = panel ? "section" : "main";
  return <Container className="cw-page">
    <article className="cw-answer">
      <header>
        <PracticeLocation delivery={{ task, className }} close={close} position={position} label={panel ? "关闭" : "返回课程"} />
        <PreviewBadge description="预览 · 示例数据，练习仅保留在当前标签页" />
      </header>
      <h1>{task.title}</h1>
      <section className="cw-card">
        <h2>{className ? "自主练习" : "自学练习"} · 无需提交</h2>
        <TaskBrief task={task} showSubmission={false} />
      </section>
      {!editor ? <p role="status">学生视角 · 只读模拟。学生可保存个人练习，教师看不到练习内容。</p> : blocked ? <p role="status">{blocked}</p> :
        <form className="cw-card" onSubmit={event => {
          event.preventDefault();
          if (!changed) return;
          try {
            editor.save(draft);
            setSaved(draft);
            setFailed(false);
          } catch { setFailed(true); }
        }}>
          <header>
            <h2><NotebookPen size={17} aria-hidden /> 我的练习</h2>
            <small>仅自己可见，保存不会改变学习进度。</small>
          </header>
          {task.mode === "workflow" && <p>在作品里调试工作流，回来记录观察结果。
            <Link to="/works" target="_blank" rel="noopener" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32">在新标签页打开作品</Link>
          </p>}
          <AnswerFields draft={draft} edit={value => { setDraft(value); setFailed(false); }} />
          <footer>
            <small role="status">{failed ? "未能保存，输入已保留，请重试。" : changed ? "有未保存的修改" :
              saved ? "已保存在当前标签页，可返回此处继续。" : "返回课程前可先保存练习。"}</small>
            <Button variant="primary" icon={saved && !changed ? <Check size={16} /> : <Save size={16} />}
              type="submit" disabled={!changed}>{saved && !changed ? "已保存" : "保存练习"}</Button>
          </footer>
        </form>}
    </article>
  </Container>;
}
