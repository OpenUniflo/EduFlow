import "./articleDraft.css";
import { useRef, useState } from "react";
import type { CourseRuntimeData } from "../runtime/courseRuntime";
import {
  saveArticleDraft,
  type CourseAuthoringDraftState,
} from "./courseAuthoringDraft";

type Props = {
  runtime: CourseRuntimeData;
  draft: CourseAuthoringDraftState;
  nodeId?: string;
  materialId?: string;
  busy?: boolean;
  commit: (next: CourseAuthoringDraftState) => boolean | Promise<boolean>;
  cancel?: () => void;
};

export function ArticleDraftForm({
  runtime,
  draft,
  nodeId,
  materialId,
  busy,
  commit,
  cancel,
}: Props) {
  const original = draft.generatedMaterials.find(
    (item) => item.id === materialId,
  );
  const [title, name] = useState(original?.title ?? "");
  const [body, write] = useState(original?.segments[0]?.content?.lead ?? "");
  const [error, fail] = useState("");
  const [saving, setSaving] = useState(false);
  const active = useRef(false);
  const disabled = busy || saving || !title.trim() || !body.trim();
  async function save() {
    if (disabled || active.current) return;
    active.current = true;
    setSaving(true);
    fail("");
    try {
      const next = saveArticleDraft(draft, runtime, {
        title,
        body,
        nodeId,
        materialId,
      });
      if (next === draft) {
        fail("文章内容没有变化。");
        return;
      }
      if (await commit(next)) {
        if (!materialId) {
          name("");
          write("");
        }
      } else fail("文章尚未保存，请检查课程提示后重试。");
    } catch (e) {
      fail(e instanceof Error ? e.message : "保存失败，请重试。");
    } finally {
      active.current = false;
      setSaving(false);
    }
  }
  return (
    <form
      className="course-article-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>{materialId ? "替换文章版本" : "添加文章材料"}</h3>
      <label>
        材料名称
        <input
          required
          value={title}
          onChange={(e) => name(e.target.value)}
          disabled={saving}
        />
      </label>
      <label>
        正文
        <textarea
          required
          rows={7}
          value={body}
          onChange={(e) => write(e.target.value)}
          disabled={saving}
        />
      </label>
      {materialId && (
        <p>保存后，当前草稿中引用这份材料的学习点将使用新版本。</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div>
        <button
          type="submit"
          className="atlas-primary cw-primary"
          disabled={disabled}
        >
          {nodeId && !materialId ? "保存并关联" : "保存文章"}
        </button>
        {cancel && (
          <button
            type="button"
            className="atlas-secondary"
            disabled={saving}
            onClick={cancel}
          >
            取消
          </button>
        )}
      </div>
    </form>
  );
}
