import { usePracticeConfirmation } from "../practice/PracticeConfirmDialog";
import { RunThreshold } from "./RunThreshold";
import { useEffect, useState } from "react";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import type {
  JsonSchema,
  WorkflowTemplateSummary,
} from "@/features/workflow/domain/v2/types";
import type { PracticeSettings } from "./model";
export function PracticeSettingsEditor({
  template,
  setTemplate,
  settings,
  change,
}: {
  template: string;
  setTemplate(id: string): void;
  settings: PracticeSettings;
  change(value: PracticeSettings): void;
}) {
  const {ask,dialog}=usePracticeConfirmation();
  const [templates, setTemplates] = useState<WorkflowTemplateSummary[]>([]),
    [schema, setSchema] = useState<JsonSchema>(),
    [output, setOutput] = useState<JsonSchema>(),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all([
      workflowApiV2.templates("course"),
      workflowApiV2.templates("starter"),
    ])
      .then(([a, b]) => {
        if (live)
          setTemplates([
            ...new Map(
              [...a.items, ...b.items].map((t) => [t.workflowId, t]),
            ).values(),
          ]);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    setSchema(undefined);setOutput(undefined);
    if (template)
      void workflowApiV2
        .template(template, "course")
        .catch(() => workflowApiV2.template(template, "starter"))
        .then((t) => {
          if (live) {
            setSchema(t.definition.inputSchema);setOutput(t.definition.outputSchema);
            setError("");
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [template]);
  return (
    <div className="cw-form">
      {dialog}
      <label>
        起步工作流
        <select
          data-field="template" aria-label="起步工作流"
          value={template}
          onChange={async(e) => {
            const next=e.target.value;
            if (template && settings.cases.some(c=>Object.keys(c.input ?? {}).length) &&
              !await ask("将清空现有案例的输入值，保留案例名称。")) return;
            change({...settings,outputSchema:undefined,resultFields:settings.submissionMode==="results"?[]:undefined,cases:settings.cases.map(c=>({...c,input:{}}))});
            setTemplate(next);
          }}
        >
          <option value="">请选择模板</option>
          {templates.map((t) => (
            <option key={t.workflowId} value={t.workflowId}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {template && <><h3>交付要求与案例</h3><RunThreshold settings={settings} outputSchema={output} change={change}/>
      {settings.cases.map((c, index) => (
        <fieldset key={c.id}>
          <legend>案例 {index + 1}</legend>
          <label>
            案例名称
            <input
              data-field="cases" value={c.name}
              onChange={(e) =>
                change({
                  ...settings,
                  cases: settings.cases.map((x) =>
                    x.id === c.id ? { ...x, name: e.target.value } : x,
                  ),
                })
              }
            />
          </label>
          <label>案例说明（选填）<input maxLength={1200} value={c.description ?? ""} onChange={e=>change({
            ...settings,cases:settings.cases.map(x=>x.id===c.id?{...x,description:e.target.value}:x)
          })}/></label>
          {schema && (
            <SchemaForm
              prefix={"case-" + c.id}
              schema={schema}
              value={c.input}
              label="测试输入"
              onChange={(input) =>
                change({
                  ...settings,
                  cases: settings.cases.map((x) =>
                    x.id === c.id ? { ...x, input } : x,
                  ),
                })
              }
            />
          )}
          {(settings.cases.length > 1 || settings.submissionMode==="definition") && (
            <button
              type="button"
              onClick={() =>
                change({
                  ...settings,
                  cases: settings.cases.filter((x) => x.id !== c.id),resultFields:settings.resultFields?.filter(f=>f.caseId!==c.id),
                })
              }
            >
              移除案例
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        disabled={settings.cases.length >= 12}
        onClick={() =>
          change({
            ...settings,
            cases: [
              ...settings.cases,
              { id: crypto.randomUUID(), name: "", input: {} },
            ],
          })
        }
      >
        添加案例
      </button>

      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
