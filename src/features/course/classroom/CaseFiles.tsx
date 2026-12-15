import { projectRuns } from "./submission";
import { useState, useMemo, useEffect } from "react";
import {
  isSlot,
  obj,
  refs,
  uploadKeys,
  fileLimit,
} from "@/features/workflow/domain/v2/files";
import type {
  JsonSchema,
  JsonValue,
} from "@/features/workflow/domain/v2/types";
import { CaseInput } from "./PublishPanel";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import { FileField, FileList } from "@/features/workflow/editor/v2/FileInput";
import {
  readAccountData,
  updateAccountData,
} from "@/shared/browser/accountStore";
import type { PracticeDelivery, PracticeRun } from "./model";

export function useCaseFiles(owner: string, d: PracticeDelivery) {
  const key = "workflow-files-" + d.id + "-" + d.releaseId;
  const [choices, set] = useState<Record<string, JsonSchema>>({});
  const [active, busy] = useState<Record<string, boolean>>({});
  const uploading = Object.values(active).some(Boolean);
  const base = d.task;
  const schema =
    base.inputSchema ?? base.starter?.root.definition.inputSchema ?? {};
  useEffect(() => {
    let live = true;
    if (base.cases.some((c) => uploadKeys(c.input).length))
      void readAccountData<Record<string, JsonSchema>>(owner, key).then((x) => {
        if (live && x) set(x);
      });
    return () => {
      live = false;
    };
  }, [owner, key, base]);
  const task = useMemo(
    () => ({
      ...base,
      cases: base.cases.map((c) => {
        const source = obj(c.input);
        const keys = uploadKeys(source);
        return keys.length
          ? {
              ...c,
              input: {
                ...source,
                ...Object.fromEntries(
                  keys.map((name) => [
                    name,
                    choices[c.id]?.[name] ?? source[name],
                  ]),
                ),
              },
            }
          : c;
      }),
    }),
    [base, choices],
  );
  const ui = base.cases.map((c) => {
    const keys = uploadKeys(c.input);
    if (!keys.length)
      return (
        <details key={c.id} className="wf-case-files wf-receipt">
          <summary>{c.name} · 教师指定（只读）</summary>
          <CaseInput input={c.input} schema={schema} />
        </details>
      );
    const fixed = Object.entries(obj(c.input)).filter(
      ([k]) => !keys.includes(k),
    );
    return (
      <section className="wf-case-files" key={c.id}>
        <h3>{c.name}</h3>
        {fixed.map(([k, v]) => (
          <div className="wf-case-fixed" key={k}>
            <small>
              {String(obj(obj(schema.properties)[k]).title || k)} · 教师指定
            </small>
            {refs(v).length ? (
              <FileList value={v} />
            ) : (
              <p>
                {typeof v === "boolean"
                  ? v
                    ? "是"
                    : "否"
                  : typeof v === "object"
                    ? JSON.stringify(v)
                    : String(v)}
              </p>
            )}
          </div>
        ))}
        {keys.map((name) => {
          const spec = obj(obj(schema.properties)[name]),
            title = String(spec.title || name);
          const change = (v: JsonValue | undefined) => {
            const replace = (prev: Record<string, JsonSchema> = {}) => ({
              ...prev,
              [c.id]: { ...prev[c.id], [name]: v ?? null },
            });
            set(replace);
            void updateAccountData<Record<string, JsonSchema>>(
              owner,
              key,
              replace,
            );
          };
          const invalid = (msg: string) =>
            busy((prev) => ({ ...prev, [c.id + ":" + name]: !!msg }));
          const val = choices[c.id]?.[name] ?? undefined;
          if (isSlot(obj(c.input)[name]))
            return (
              <FileField
                key={name}
                required
                title={title}
                schema={spec}
                value={val}
                change={change}
                invalid={invalid}
              />
            );
          return (
            <SchemaForm
              key={name}
              prefix={"student-" + c.id + "-" + name}
              label={title}
              modeToggle="none"
              schema={{
                type: "object",
                additionalProperties: false,
                properties: { [name]: spec },
                required: [name],
              }}
              value={val === undefined ? {} : { [name]: val }}
              onChange={(next) => change(obj(next)[name])}
              showValidation={val !== undefined}
            />
          );
        })}
        {keys.length > 0 && (
          <small>
            修改输入后只需重跑此案例。
            {keys.some((k) => isSlot(obj(c.input)[k]))
              ? "原文件留在本机，教师只看到使用标记和提交结果。"
              : ""}
          </small>
        )}
      </section>
    );
  });
  function ready(id: string) {
    const input = task.cases.find((c) => c.id === id)?.input;
    return (
      !uploadKeys(input).length &&
      !uploadKeys(base.cases.find((c) => c.id === id)?.input).some(
        (k) =>
          typeof obj(input)[k] === "string" && !String(obj(input)[k]).trim(),
      ) &&
      validateSchemaValue(schema, input).valid
    );
  }
  return { task, ui, uploading, ready };
}
export function checkCase(input: unknown) {
  if (uploadKeys(input).length) throw Error("请补齐案例输入。");
  const error = fileLimit(input);
  if (error) throw Error(error);
}
export function SubmissionFiles({ runs }: { runs: PracticeRun[] }) {
  try {
    const projected = projectRuns(runs);
    return <section className="wf-case-files">
      <b>教师可见内容 · {runs.length} 次运行</b>
      <p>提交工作流定义、案例字段、执行状态、结果和自评。模型生成的结果也会提交，请先检查。文件仅显示使用标记，不提供原件。</p>
      {projected.map((run,i) => <details key={run.runId}><summary>案例 {i+1} · 查看提交内容</summary>
        <h4>提交结果</h4><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(run.output,null,2)}</pre>
        <h4>案例输入</h4><CaseInput input={run.input} schema={run.document.definition.inputSchema}/>
        <details><summary>查看工作流定义、状态与自评</summary>
          <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:"32vh",overflow:"auto"}}>{JSON.stringify({document:run.document,references:run.references,steps:run.steps,selfReview:run.selfReview},null,2)}</pre>
        </details></details>)}
    </section>;
  } catch (error) { return <p role="alert">{(error as Error).message}</p>; }
}
