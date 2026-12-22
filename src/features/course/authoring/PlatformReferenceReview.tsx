import { useEffect, useRef } from "react";
import type { platformReferences } from "../learningPoints/platformReferences";

export function PlatformReferenceReview({
  proposal,
  accept,
  close,
}: {
  proposal: ReturnType<typeof platformReferences>;
  accept(): void;
  close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const copying = Object.keys(proposal.copies).length > 0;
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      className="cw-card cw-dialog cw-publish-dialog"
      aria-label="核对班级引用"
    >
      <h2>核对班级引用</h2>
      <p>
        以下学习点将按所示版本加入本次课程草稿。原文保留，已发布版本和历史进度不变。保存后请再次点击「发布到班级」核对发放范围。
      </p>
      {copying && (
        <p role="alert">
          旧正文与原文不同的学习点将保留本课正文，创建独立副本，不继承原点进度。请核对下方差异。
        </p>
      )}
      {proposal.pending.map((id) => {
        const point = proposal.next.pointReferences[id];
        const copy = Object.prototype.hasOwnProperty.call(proposal.copies, id);
        return (
          <details key={id} open={copy}>
            <summary>
              {point.title} · {copy ? "创建副本" : "引用"} · {point.revisionId}
            </summary>
            {copy && (
              <>
                <h3>本课正文</h3>
                <p className="ct-read">{proposal.copies[id] || "无正文"}</p>
                <h3>原文</h3>
              </>
            )}
            <p className="ct-read">{point.description || "无正文"}</p>
          </details>
        );
      })}
      <footer>
        <button onClick={close}>返回修改</button>
        <button className="rf-primary" onClick={accept}>
          {copying ? "确认创建副本并保存" : "确认引用并保存"}
        </button>
      </footer>
    </dialog>
  );
}
