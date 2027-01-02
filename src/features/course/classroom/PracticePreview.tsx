import { useEffect, useState } from "react";
import { Check, Save } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import { PreviewBadge } from "@/shared/ui/PreviewBadge";
import { shouldHandleShellEscape } from "@/shared/ui/escapeLayer";
import { AnswerFields } from "./AnswerFields";
import { TaskBrief } from "./PublishPanel";
import { PracticeLocation } from "./TaskRound";
import type { PrivatePractice } from "./practicePreviewContext";
import "./classroom.css";
import "./practiceResponse.css";

/** Only for an explicit rehearsal or sample without a delivery. Formal work
 * always goes through the existing assignment editor or StudentTask. */
export default function PracticePreview({ practice, position, className, close, blocked, panel, rehearsal, draftKey }: {
  practice: PrivatePractice | Pick<PrivatePractice, "task">;
  position?: string | string[];
  className?: string;
  blocked?: string;
  close: () => void;
  panel?: boolean;
  rehearsal?: boolean;
  draftKey?: string;
}) {
  const { task } = practice;
  const editor = "save" in practice ? practice : undefined;
  const [saved, setSaved] = useState(() => editor?.read());
  const [draft, setDraft] = useState(() => {
    if (draftKey) try {
      const data = JSON.parse(sessionStorage.getItem(draftKey) || "null");
      if (typeof data?.note === "string" && typeof data.link === "string") return {note:String(data.note),link:String(data.link)};
    } catch { /* Fall back to the last saved response. */ }
    return saved ?? { note: "", link: "" };
  });
  const changed = draft.note !== (saved?.note ?? "") || draft.link !== (saved?.link ?? "");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!draftKey || !editor) return;
    try {
      if (changed) sessionStorage.setItem(draftKey,JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey);
    } catch { setFailed(true); }
  },[draftKey,changed,draft,editor]);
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
  return <Container className="cw-page cw-answer-page">
    <article className="cw-answer">
      <header>
        <PracticeLocation delivery={{ task, className }} close={close} position={position} label={panel ? "关闭" : "返回课程"} />
        {rehearsal ? <small>学生视角 · 仅本次模拟</small> : <PreviewBadge description="预览 · 示例数据，练习仅保留在当前标签页" />}
      </header>
      <div className="cw-desk-heading"><h1>{task.title}</h1></div>
      <div className="cw-desk">
      <section className="cw-reading">
        <h2>{className ? "自主练习" : "自学练习"} · 无需提交</h2>
        <TaskBrief task={task} showSubmission={false} />
      </section>
      {!editor ? <p className="cw-writing-side" role="status">学生视角 · 只读模拟。学生可保存个人练习，教师看不到练习内容。</p> : blocked ? <p className="cw-writing-side" role="status">{blocked}</p> :
        <form className="cw-writing-side" onSubmit={event => {
          event.preventDefault();
          if (!changed) return;
          try {
            editor.save(draft);
            setSaved(draft);
            setFailed(false);
          } catch { setFailed(true); }
        }}>
          {task.mode === "workflow" && <p>在作品里调试工作流，回来记录观察结果。
            <Link to="/works" target="_blank" rel="noopener" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32">在新标签页打开作品</Link>
          </p>}
          <AnswerFields desk={{privateNote:rehearsal?"模拟保存不会提交给教师，退出预览后清除。":"仅自己可见，保存不会改变学习进度。",
            counter:<span>{draft.note.length} / 12,000 字符</span>}} draft={draft} edit={value => { setDraft(value); setFailed(false); }} />
          <footer className="cw-desk-actions">
            <small role="status">{failed ? "未能保存，输入已保留，请重试。" : changed ? "有未保存的修改" :
              saved ? rehearsal ? "已保存在本次模拟中。" : "已保存在当前标签页，可返回此处继续。" : "返回课程前可先保存练习。"}</small>
            <Button variant="primary" icon={saved && !changed ? <Check size={16} /> : <Save size={16} />}
              type="submit" disabled={!changed}>{saved && !changed ? "已保存" : "保存练习"}</Button>
          </footer>
        </form>}
      </div>
    </article>
  </Container>;
}
