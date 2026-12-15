import {TeachingSource} from "./TeachingSources";
import {caseSchema,isValueSlot,isSlot,isLocalFileUsed,refs} from "@/features/workflow/domain/v2/files";
import {FieldEditor} from "./FieldEditor";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, Copy, Pencil, Trash2, Target, BookOpen, ChevronDown, X, Flag } from "lucide-react";
import { workflowApiV2 as api } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import type { JsonSchema, JsonValue, WorkflowTemplateSummary } from "@/features/workflow/domain/v2/types";
import { asText, ruleText, type Rubric, type Criterion } from "./assessment";
import type { PracticeSettings, PracticeCase } from "./model";
import "./rating.css";

export function Modal({
  title,
  children,
  close,
  footer,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="rf rf-modal"
      aria-label={title}
      ref={ref}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
    >
      <header className="rf-line">
        <h2>{title}</h2>
        <button aria-label="关闭弹窗" onClick={close}>
          <X />
        </button>
      </header>
      <div className="rf-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
function summaryText(value: JsonValue | undefined) {
  const rows=Array.isArray(value)?value:value&&typeof value==="object"?value.results??value.items??value.documents:undefined;
  if(Array.isArray(rows)&&rows.length&&rows.every(x=>x&&typeof x==="object"&&!Array.isArray(x))){
    const first=rows[0] as Record<string,JsonValue>;
    return rows.length+" 条"+(typeof first.title==="string"?" · "+first.title.slice(0,90):"");
  }
  const text=asText(value);
  return text.length>150?text.slice(0,150)+"…":text;
}
export function valueSummary(v: JsonValue | undefined, schema?: JsonSchema) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return summaryText(v) || "—";
  const props = schema?.properties;
  return (
    Object.entries(v)
      .map(([k, x]) => {
        const prop = props && typeof props === "object" && !Array.isArray(props) ? props[k] : null;
        return (
          ((prop && typeof prop === "object" && !Array.isArray(prop) && prop.title) || k) +
          " " +
          (isLocalFileUsed(x) ? "已使用本机文件（未提交原件）" : isValueSlot(x) ? "由学生填写" : isSlot(x) ? "由学生在本机选择" : refs(x).length ? refs(x).map(f=>f.name).join("、") : typeof x === "boolean" ? (x ? "是" : "否") : summaryText(x))
        );
      })
      .join(" · ") || "—"
  );
}
const methods = { ai: "AI 语义评分", exact: "精确匹配", keyword: "包含关键词" };
const ruleOptions = { all: "所有案例均通过", average: "平均分达到及格线", ratio: "达到指定通过比例" };
export function RatingStudio({
  settings: s,
  template,
  change,
  setTemplate,
  basics,
  body,
}: {
  settings: PracticeSettings;
  template: string;
  change: (s: PracticeSettings) => void;
  setTemplate: (id: string) => void;
  basics: ReactNode;
  body: ReactNode;
}) {
  const r = s.rubric!;
  const patch = (d: Partial<PracticeSettings>) => change({ ...s, ...d });
  const rule = (d: Partial<Rubric>) => patch({ rubric: { ...r, ...d } });
  const [templates, options] = useState<WorkflowTemplateSummary[]>([]);
  const [editing, edit] = useState<PracticeCase>();
  const [problem, fail] = useState("");
  const [active, mark] = useState(0);
  const [issue, error] = useState("");
  const [busy, loading] = useState(false);
  const [removing, remove] = useState<PracticeCase>();
  const [dimension, select] = useState<Criterion>();
  const root = useRef<HTMLDivElement>(null);
  const current = useRef(s);
  current.current = s;
  useEffect(() => {
    let live = true;
    void Promise.all([api.templates("course"), api.templates("starter")])
      .then((groups) => {
        if (live)
          options([
            ...new Map(groups.flatMap((g) => g.items.map((t) => [t.workflowId, t] as const))).values(),
          ]);
      })
      .catch(() => fail("模板读取失败，请重新打开任务。"));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const host = root.current?.closest<HTMLElement>(".cw-task-scroll");
    if (!host) return;
    const panes = Array.from(host.querySelectorAll<HTMLElement>("[data-part]"));

    const update = () =>
      mark(
        host.scrollTop > 0 && host.scrollTop + host.clientHeight >= host.scrollHeight - 2
          ? 2
          : panes.reduce(
              (a, n, i) => (n.getBoundingClientRect().top <= host.getBoundingClientRect().top + 87 ? i : a),
              0
            )
      );
    const obs = new ResizeObserver(() => {

      update();
    });
    obs.observe(host);
    panes.forEach(pane=>obs.observe(pane));
    host.addEventListener("scroll", update);
    return () => {
      obs.disconnect();
      host.removeEventListener("scroll", update);
    };
  }, []);
  useEffect(() => {
    if (template.startsWith("teach:") || !template || (s.inputSchema && s.outputSchema)) {
      loading(false);
      return;
    }
    let live = true;
    loading(true);
    void api
      .template(template)
      .then((t) => {
        if (live)
          change({
            ...current.current,
            inputSchema: t.definition.inputSchema,
            outputSchema: t.definition.outputSchema,
          });
      })
      .catch(() => {
        if (live) fail("起步工作流不可用，请重新选择。");
      })
      .finally(() => {
        if (live) loading(false);
      });
    return () => {
      live = false;
    };
  }, [template]);
  const changeTemplate = (id: string) => {
    if (s.cases.length && !window.confirm("更换后请重新核对案例输入和预期输出，保留现有内容？")) return;
    fail("");
    setTemplate(id);
    patch({ inputSchema: undefined, outputSchema: undefined });
  };
  const start = (c: PracticeCase) => {
    edit(c);
    error("");
  };
  const saveCase = () => {
    if (!editing) return;
    const c = { ...editing, name: editing.name.trim() };
    if (!c.name || s.cases.some((x) => x.name === c.name && x.id !== c.id))
      return error("请填写不重复的案例名称。");
    if (
      editing.expected !== undefined &&
      s.outputSchema &&
      !validateSchemaValue({ ...s.outputSchema, required: [] }, editing.expected).valid
    )
      return error("预期输出的字段类型不正确。");
    if (!validateSchemaValue(caseSchema(s.inputSchema ?? {},c.input), c.input).valid)
      return error("输入参数不符合要求，请补全必填字段并检查类型。");
    patch({
      cases: s.cases.some((x) => x.id === c.id)
        ? s.cases.map((x) => (x.id === c.id ? c : x))
        : [...s.cases, c],
    });
    edit(undefined);
  };
  const clone = (ex: PracticeCase) => {
    let title = "",
      n = 0;
    do {
      n++;
      title = ex.name.slice(0, 106) + "（副本" + (n > 1 ? " " + n : "") + "）";
    } while (s.cases.some((c) => c.name === title));
    start({ ...structuredClone(ex), id: crypto.randomUUID(), name: title });
  };
  const setDim = (id: string, d: Partial<Criterion>) =>
    rule({ criteria: r.criteria.map((c) => (c.id === id ? { ...c, ...d } : c)) });
  const total = r.criteria.reduce((n, c) => n + c.max, 0);
  const num = (label: string, v: number, set: (v: number) => void, min = 0, max = 100) => (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      value={v || ""}
      placeholder={min ? "必填" : "0"}
      onChange={(e) => set(Number(e.target.value))}
    />
  );
  const choose = r.source === "choose";
  const outFields = Object.keys(s.outputSchema?.properties ?? {});
  return (
    <div className="rf rf-studio" ref={root}>
      <nav>
        {["题目设置", "测试案例", "评分设置"].map((label, i) => (
          <button
            key={i}
            aria-current={i === active ? "location" : undefined}
            onClick={() => {
              root.current?.querySelectorAll("[data-part]")[i].scrollIntoView({ block: "start" });
              mark(i);
            }}
          >
            {label}
            {i > 0 && <small>{i === 1 ? s.cases.length : r.criteria.length}</small>}
          </button>
        ))}
      </nav>
      <section data-part="1" className="rf-card">
        <h3>
          <i>01</i>题目设置
        </h3>
        <div className="rf-pair">
          {basics}
          <div className="rf-source">
            任务工作流
            <div className="rf-row">
              <div className="rf-switch">
                {(["preset", "choose"] as const).map((v, i) => (
                  <button key={v} aria-pressed={r.source === v} onClick={() => rule({ source: v })}>
                    {i ? "学生自选" : "教师预设"}
                  </button>
                ))}
              </div>
              <select
                aria-label="起步工作流"
                data-field="template"
                disabled={busy}
                value={template}
                onChange={(e) => changeTemplate(e.target.value)}
              >
                <option value="">{choose ? "自定义输入输出" : "从模板库选择"}</option>
                {template.startsWith("teach:")&&<option value={template}>我的作品 · 已选定</option>}
                {templates.map((t) => (
                  <option key={t.workflowId} value={t.workflowId}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
        <small>
          {choose
            ? "学生从自己的作品中选择兼容的工作流。可借用模板的字段定义。"
            : "学生获得可编辑的个人副本，所有案例共用一份工作流。"}
        </small>
        {!choose&&<TeachingSource id={template} settings={s} select={(id,p)=>{setTemplate(id);patch({inputSchema:p.root.definition.inputSchema,outputSchema:p.root.definition.outputSchema})}}/>}
        {problem && <p role="alert">{problem}</p>}
        {choose && (
          <div className="rf-fields-stack" key={template + String(busy)}>
            <FieldEditor
              label="输入结构"
              value={s.inputSchema}
              set={(inputSchema) => patch({ inputSchema })}
            />
            <FieldEditor
              label="输出结构"
              value={s.outputSchema}
              set={(outputSchema) => patch({ outputSchema })}
            />
          </div>
        )}
        {body}
        <details>
          <summary>
            <BookOpen />
            参考资料 <small>{s.resource ? "已填写" : "选填"}</small>
            <ChevronDown />
          </summary>
          <textarea
            aria-label="参考资料"
            maxLength={12000}
            placeholder="粘贴补充材料或制度说明"
            rows={4}
            value={s.resource ?? ""}
            onChange={(e) => patch({ resource: e.target.value })}
          />
        </details>
      </section>
      <section data-part="2" className="rf-card">
        <div className="rf-line">
          <h3>
            <i>02</i>测试案例<small>{s.cases.length} 个必做</small>
          </h3>
          <button
            data-field="cases"
            className="rf-soft"
            disabled={s.cases.length >= 12 || busy}
            onClick={() => start({ id: crypto.randomUUID(), name: "", input: {} })}
          >
            <Plus />
            添加案例
          </button>
        </div>
        <small>每个案例使用同一版工作流。预期值仅用于服务端核对。</small>
        <div className="rf-table">
          <div className="rf-case cap">
            <span>案例名称</span>
            <span>输入参数</span>
            <span>预期输出</span>
            <span>操作</span>
          </div>
          {s.cases.map((c) => (
            <div key={c.id} className="rf-case">
              <b>{c.name}</b>
              <span data-label="输入参数">{valueSummary(c.input, s.inputSchema)}</span>
              <span data-label="预期输出">{valueSummary(c.expected, s.outputSchema)}</span>
              <div className="rf-tools">
                <button title="编辑" aria-label={"编辑案例" + c.name} onClick={() => start(c)}>
                  <Pencil />
                </button>
                <button
                  title="复制"
                  aria-label={"复制案例" + c.name}
                  disabled={s.cases.length >= 12}
                  onClick={() => clone(c)}
                >
                  <Copy />
                </button>
                <button title="删除" aria-label={"删除案例" + c.name} onClick={() => remove(c)}>
                  <Trash2 />
                </button>
              </div>
            </div>
          ))}
          {!s.cases.length && <p>添加第一组输入，学生就能用它测试工作流。</p>}
        </div>
      </section>
      <section data-part="3" className="rf-grid">
        <div className="rf-card">
          <div className="rf-line">
            <h3>
              <i>03</i>评分设置
            </h3>
            <button
              className="rf-soft"
              disabled={r.criteria.length >= 20}
              data-field="criteria"
              onClick={() => {
                error("");
                select({
                  id: crypto.randomUUID(),
                  field: "",
                  name: "",
                  description: "",
                  max: 10,
                  min: 0,
                  method: "ai",
                });
              }}
            >
              <Plus />
              添加维度
            </button>
          </div>
          <small>按最终输出逐项评分。最低分留空表示不限。</small>
          <div className="rf-table">
            <div className="rf-dim cap">
              <span>评分维度与说明</span>
              <span>满分</span>
              <span>最低分</span>
            </div>
            {r.criteria.map((c) => (
              <div key={c.id} className="rf-dim">
                <div>
                  <b>{c.name}</b> <small>{methods[c.method]}</small>
                  <p>{c.description}</p>
                </div>
                <div className="rf-points">
                  <small>满分</small>
                  {num(c.name + "满分", c.max, (max) => setDim(c.id, { max }), 1)}
                </div>
                <div className="rf-points">
                  <small>最低分</small>
                  {num(c.name + "最低分", c.min, (min) => setDim(c.id, { min }), 0, c.max)}
                </div>
                <button
                  aria-label={"编辑维度" + c.name}
                  onClick={() => {
                    error("");
                    select(c);
                  }}
                >
                  <Pencil />
                </button>
              </div>
            ))}
          </div>
          <div className="rf-line">
            <b>总分</b>
            <b>
              {total} 分 {total !== 100 && "· 折算为百分制"}
            </b>
          </div>
          <div className="rf-distribution">
            {r.criteria.map((c) => (
              <span key={c.id} title={c.name} style={{ flex: c.max }} />
            ))}
          </div>
        </div>
        <section className="rf-card rf-conditions">
          <h3>
            <Target />
            通过条件
          </h3>
          <div className="rf-line">
            单案例及格线{num("单案例及格线", r.cutoff, (cutoff) => rule({ cutoff }))}
          </div>
          <label>
            任务通过规则
            <select
              aria-label="任务通过规则"
              value={r.mode}
              onChange={(e) => rule({ mode: e.target.value as Rubric["mode"] })}
            >
              {Object.entries(ruleOptions).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {r.mode === "ratio" && (
            <div className="rf-line">
              通过比例 (%) {num("通过比例", r.ratio, (ratio) => rule({ ratio }), 1)}
            </div>
          )}
          <label className="rf-check">
            <input type="checkbox" checked={r.auto} onChange={(e) => rule({ auto: e.target.checked })} />
            运行后自动评价
          </label>
          <small>使用个人模型时，由学生首次确认。</small>
          <div className="rf-call">
            <h4>
              <Flag />
              规则摘要
            </h4>
            <p aria-live="polite">{ruleText(r, s.cases.length)}</p>
            {r.auto ? "运行后自动生成评价。" : "学生手动生成评价。"}
          </div>
        </section>
      </section>
      {editing && (
        <Modal
          title={s.cases.some((x) => x.id === editing.id) ? "编辑案例" : "添加案例"}
          close={() => edit(undefined)}
          footer={
            <button className="rf-primary" onClick={saveCase}>
              保存案例
            </button>
          }
        >
          <label>
            案例名称
            <input
              maxLength={110}
              value={editing.name}
              onChange={(e) => edit({ ...editing, name: e.target.value })}
            />
          </label>
          <SchemaForm
            schema={s.inputSchema ?? { type: "object" }}
            showValidation={!!issue}
            prefix="example"
            label="测试输入"
            value={editing.input}
            onChange={(input) => edit({ ...editing, input })}
          />
          <SchemaForm
            schema={s.outputSchema ?? { type: "object" }}
            prefix="expected"
            label="预期输出"
            value={editing.expected ?? {}}
            showValidation={false}
            onChange={(expected) => edit({ ...editing, expected })}
          />
          <small>仅教师可见。固定案例精确匹配填写完整值。含学生输入的案例只检查该项是否有输出，内容由教师定评。关键词检查填写需包含的文字。AI 评分无需填写预期值。</small>
          {issue && <p role="alert">{issue}</p>}
        </Modal>
      )}
      {dimension && (
        <Modal
          title="评分维度"
          close={() => select(undefined)}
          footer={
            <>
              {r.criteria.length > 1 && r.criteria.some((c) => c.id === dimension.id) && (
                <button
                  onClick={() => {
                    rule({ criteria: r.criteria.filter((c) => c.id !== dimension.id) });
                    select(undefined);
                  }}
                >
                  删除维度
                </button>
              )}
              <button
                className="rf-primary"
                onClick={() => {
                  if (
                    !dimension.name.trim() ||
                    !dimension.description.trim() ||
                    dimension.min < 0 ||
                    dimension.max <= 0 ||
                    dimension.min > dimension.max ||
                    dimension.max > 100 ||
                    r.criteria.some((x) => x.id !== dimension.id && x.name === dimension.name)
                  )
                    return error("请核对名称、说明及分值，名称不可重复。");
                  if (r.criteria.some((x) => x.id === dimension.id)) setDim(dimension.id, dimension);
                  else rule({ criteria: [...r.criteria, dimension] });
                  select(undefined);
                }}
              >
                保存维度
              </button>
            </>
          }
        >
          <label>
            维度名称
            <input
              aria-label="维度名称"
              value={dimension.name}
              maxLength={120}
              onChange={(e) => select({ ...dimension, name: e.target.value })}
            />
          </label>
          <label>
            评分说明
            <textarea
              aria-label="评分说明"
              rows={3}
              maxLength={1500}
              value={dimension.description}
              onChange={(e) => select({ ...dimension, description: e.target.value })}
            />
          </label>
          <label>
            评价方式
            <select
              aria-label="评价方式"
              value={dimension.method}
              onChange={(e) => select({ ...dimension, method: e.target.value as Criterion["method"] })}
            >
              {Object.entries(methods).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            输出字段
            <input
              list="rf-output"
              placeholder="全部输出"
              value={dimension.field}
              onChange={(e) => select({ ...dimension, field: e.target.value })}
            />
            <datalist id="rf-output">
              {outFields.map((k) => (
                <option value={k} key={k} />
              ))}
            </datalist>
          </label>
          <div className="rf-row">
            {outFields.map((k) => (
              <button key={k} className="rf-soft" onClick={() => select({ ...dimension, field: k })}>
                {k}
              </button>
            ))}
          </div>
          <div className="rf-pair">
            <label>满分{num("维度满分", dimension.max, (max) => select({ ...dimension, max }), 1)}</label>
            <label>
              最低分
              {num("维度最低分", dimension.min, (min) => select({ ...dimension, min }), 0, dimension.max)}
            </label>
          </div>
          {issue && <p role="alert">{issue}</p>}
        </Modal>
      )}
      {removing && (
        <Modal
          title="删除案例"
          close={() => remove(undefined)}
          footer={
            <button
              className="rf-primary"
              onClick={() => {
                patch({ cases: s.cases.filter((c) => c.id !== removing.id) });
                remove(undefined);
              }}
            >
              确认删除
            </button>
          }
        >
          从草稿中移除「{removing.name}」？已发布的版本将保留。
        </Modal>
      )}
    </div>
  );
}
