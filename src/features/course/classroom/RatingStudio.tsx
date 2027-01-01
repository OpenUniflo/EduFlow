import { usePracticeConfirmation } from "../practice/PracticeConfirmDialog";
import { RunThreshold } from "./RunThreshold";
import {TeachingSource} from "./TeachingSources";
import {caseSchema,isValueSlot,isSlot,isLocalFileUsed,refs} from "@/features/workflow/domain/v2/files";
import {FieldEditor} from "./FieldEditor";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Plus, Copy, Pencil, Trash2, BookOpen, ChevronDown, X } from "lucide-react";
import { workflowApiV2 as api } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import type { JsonSchema, JsonValue, WorkflowTemplateSummary } from "@/features/workflow/domain/v2/types";
import { asText } from "./assessment";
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
  // Close while the dialog is still attached so the browser can restore
  // focus to the button that opened it.
  useLayoutEffect(() => {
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
const ruleOptions = { all: "所有案例均通过", average: "平均分达到及格线", ratio: "达到指定通过比例" };
export function RatingStudio({
  showSubmission=true,
  settings: s,
  template,
  change,
  setTemplate,
  basics,
  body,
}: {
  showSubmission?:boolean;
  settings: PracticeSettings;
  template: string;
  change: (s: PracticeSettings) => void;
  setTemplate: (id: string) => void;
  basics: ReactNode;
  body: ReactNode;
}) {
  const r = s.guidance!;
  const patch = (d: Partial<PracticeSettings>) => change({ ...s, ...d });
  const rule = (d: Partial<typeof r>) => patch({ guidance: { ...r, ...d } });
  const [templates, options] = useState<WorkflowTemplateSummary[]>([]);
  const [editing, edit] = useState<PracticeCase>();
  const [inputIssue, setInputIssue] = useState("");
  const [expectedIssue, setExpectedIssue] = useState("");
  const [problem, fail] = useState("");
  const [active, mark] = useState(0);
  const [issue, error] = useState("");
  const [busy, loading] = useState(false);
  const [removing, remove] = useState<PracticeCase>();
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
  const {ask,dialog}=usePracticeConfirmation();
  const changeTemplate = async (id: string) => {
    if (s.cases.length && !await ask("将保留现有案例。更换后请重新核对输入和预期输出。")) return;
    fail("");
    setTemplate(id);
    patch({ inputSchema: undefined, outputSchema: undefined, resultFields:s.submissionMode==="results"?[]:undefined });
  };
  const start = (c: PracticeCase) => {
    setInputIssue("");
    setExpectedIssue("");
    edit(c);
    error("");
  };
  const saveCase = () => {
    // An invalid raw edit stays inside SchemaForm. Its last parsed value
    // must not silently replace the text still shown to the teacher.
    if (!editing || inputIssue || expectedIssue) return;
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
  const choose = r.source === "choose";
  return (
    <div className="rf rf-studio" ref={root}>
      {dialog}
      <nav>
        {["题目设置", "测试案例", showSubmission?"任务要求":"自查要点"].map((label, i) => (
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
            <i>02</i>{showSubmission?"交付要求与案例":"练习案例"}<small>{s.cases.length} 个{s.submissionMode==="definition"?"练习":"案例"}</small>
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
        <small>每个案例使用同一版工作流。预期输出选填，仅教师可见。</small>
        <div hidden={!showSubmission}><RunThreshold settings={s} change={change}/></div>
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
      <section data-part="3" className="rf-card">
        <div className="rf-line">
          <h3><i>03</i>{showSubmission?"任务要求":"自查要点（选填）"}</h3>
          <button type="button" className="rf-soft" disabled={r.criteria.length>=20}
            onClick={()=>rule({criteria:[...r.criteria,{id:crypto.randomUUID(),name:"",description:""}]})}><Plus/>添加要求</button>
        </div>
        <p>告诉学生要完成什么，以及如何检查成果。{showSubmission && "批阅时可以逐项反馈。"}</p>
        {r.criteria.map((c,i)=>{
          const changeItem=(d:Partial<typeof c>)=>rule({criteria:r.criteria.map(x=>x.id===c.id?{...x,...d}:x)});
          return <div key={c.id} className="rf-requirement">
            <label>要求 {i+1}<input data-field="criteria" value={c.name} maxLength={150} placeholder="填写要求名称" onChange={e=>changeItem({name:e.target.value})}/></label>
            <label>说明（可选）<textarea rows={2} maxLength={1500} value={c.description} onChange={e=>changeItem({description:e.target.value})}/></label>
            <button type="button" aria-label={"删除要求 "+(i+1)} disabled={r.criteria.length===1} onClick={()=>rule({criteria:r.criteria.filter(x=>x.id!==c.id)})}><Trash2/>删除</button>
          </div>
        })}
      </section>
      {editing && (
        <Modal
          title={s.cases.some((x) => x.id === editing.id) ? "编辑案例" : "添加案例"}
          close={() => edit(undefined)}
          footer={
            <button className="rf-primary" disabled={!!inputIssue || !!expectedIssue} onClick={saveCase}>
              保存案例
            </button>
          }
        >
          <label>
            案例名称 · 必填
            <input aria-label="案例名称" required
              maxLength={110}
              value={editing.name}
              onChange={(e) => {error("");edit({ ...editing, name: e.target.value })}}
            />
          </label>
          <SchemaForm
            schema={s.inputSchema ?? { type: "object" }}
            showValidation={!!issue}
            prefix="example"
            label="测试输入"
            onInvalid={setInputIssue}
            value={editing.input}
            onChange={(input) => {error("");edit({ ...editing, input })}}
          />
          <SchemaForm
            schema={{ ...(s.outputSchema ?? { type: "object" }), required: [] }}
            prefix="expected"
            rootRequired={false}
            label="预期输出"
            onInvalid={setExpectedIssue}
            value={editing.expected ?? {}}
            showValidation={false}
            onChange={(expected) => {error("");edit({ ...editing, expected })}}
          />
          <small>仅教师可见，可留空。用于复跑时对照结果。</small>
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
                patch({ cases: s.cases.filter((c) => c.id !== removing.id),resultFields:s.resultFields?.filter(f=>f.caseId!==removing.id) });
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
