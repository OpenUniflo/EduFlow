import { WorkflowTransfer } from "@/features/workflow/editor/v2/WorkflowTransfer";
import { type WorkflowPackage } from "@/features/workflow/domain/v2/workflowPackage";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { frozenReferences } from "@/features/workflow/editor/v2/referenceDocuments";
import { LiveWorkflowEditor } from "@/features/workflow/editor/v2/LiveWorkflowEditor";
import { WorkflowV2Route } from "@/features/workflow/pages/WorkflowV2Entry";
import { SchemaForm } from "@/features/workflow/editor/v2/SchemaForm";
import { createEditorV2 } from "@/features/workflow/domain/v2/factory";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import {
  fileLimit,
  obj,
  uploadKeys,
} from "@/features/workflow/domain/v2/files";
import { validateSchemaValue } from "@/features/workflow/domain/v2/validation";
import {
  resourceList,
  type TeachingPack,
} from "@/features/workflow/domain/v2/teachingPack";
import type {
  JsonValue,
  WorkflowDocumentV2,
} from "@/features/workflow/domain/v2/types";
import type { PracticeCase, PracticeRun } from "./model";
import { classRequest } from "./client";
import { browserApi } from "./taskReview";
import { SubmissionTrial } from "./SubmissionTrial";
import { CaseInput } from "./PublishPanel";
import "./teachingCanvas.css";
import "./submittedWorkflow.css";
import "./rating.css";

export async function loadPack(
  id: string,
  purpose?: "course" | "starter",
): Promise<TeachingPack> {
  if (id.startsWith("teach:")) return classRequest("pinned-workflow", { id });
  const tpl = await workflowApiV2.template(id, purpose);
  const doc = ({
    definition,
    editor,
  }: Partial<WorkflowDocumentV2> & Pick<WorkflowDocumentV2, "definition">) => ({
    definition,
    editor: editor?.nodes ? editor : createEditorV2(definition),
  });
  return { root: doc(tpl), children: (tpl.components ?? []).map(doc) };
}

export function CanvasDialog({
  children,
  close,
  title,
}: {
  children: ReactNode;
  close?: () => void;
  title: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return createPortal(
    <dialog
      className="ef-teach-canvas"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close?.();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </dialog>,
    document.body,
  );
}

export function EditWork({ id, back }: { id: string; back: () => void }) {
  const [owner, setOwner] = useState(""),
    [work, open] = useState(id);
  const onExit = useRef(back);
  useEffect(() => {
    onExit.current = back;
  }, [back]);
  useEffect(() => {
    let live = true;
    void browserApi()
      .currentOwner()
      .then((x) => {
        if (live) setOwner(x);
      })
      .catch(() => {
        if (live) onExit.current();
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <CanvasDialog title="编辑教学工作流">
      {owner && (
        <WorkflowV2Route
          ownerId={owner}
          workflowId={work}
          navigation={null}
          onOpen={open}
          onBack={() => (work !== id ? open(id) : back())}
        />
      )}
    </CanvasDialog>
  );
}

export function TeachingCanvas({
  pack,
  close,
  cases = [],
  trial = false,
  copy,
}: {
  pack: TeachingPack;
  close(): void;
  cases?: PracticeCase[];
  trial?: boolean;
  copy?: () => void;
}) {
  const [owner, setOwner] = useState(""),
    [panel, show] = useState(trial),
    [record, setRecord] = useState<PracticeRun>(),
    [source, run] = useState<PracticeRun>();
  const [setup,configure]=useState(false);
  const [prepared,bind]=useState<WorkflowPackage>();
  const [selected, select] = useState(0),
    [input, change] = useState<JsonValue>({}),
    [error, fail] = useState(""),
    [invalid, block] = useState("");
  const sample = cases[selected],
    root = pack.root,
    def = root.definition;
  const fields = sample
    ? uploadKeys(sample.input)
    : Object.keys(obj(def.inputSchema.properties));
  const fixed = sample
    ? Object.fromEntries(
        Object.entries(obj(sample.input)).filter(([k]) => !fields.includes(k)),
      )
    : {};
  const resources = resourceList(pack);
  const references = useMemo(() => frozenReferences(pack.children, "teaching"), [pack.children]);
  useEffect(() => {
    void browserApi()
      .currentOwner()
      .then(setOwner)
      .catch((e) => fail(e.message));
  }, []);
  function trialPack():WorkflowPackage{
    const temporary=structuredClone(pack);
    for(const d of [temporary.root,...temporary.children]){
      for(const node of d.definition.nodes){
        if(node.type==="core.llm")node.config.providerRef="eflow:pending:model:default";
        if(node.type==="core.tool")node.config.toolRef="eflow:pending:tool:"+d.definition.workflowId+":"+node.id;
      }
    }
    return {...temporary,format:"eduflow.workflow",version:2};
  }
  const [checked, check] = useState(false);
  const [attempt, focus] = useState(0);
  const value = sample ? { ...obj(input), ...fixed } : input;
  const validation = validateSchemaValue(def.inputSchema, value);
  const issue = fileLimit(value) || invalid || (!validation.valid && "请补全输入，并检查各字段的类型。");
  function resetTrial() {
    run(undefined);
    setRecord(undefined);
    focus(0);
    check(false);
    fail("");
  }
  async function start() {
    try {
      fail("");
      if (issue) {
        check(true);
        focus(n => n+1);
        return;
      }
      if(resources.length&&!prepared){configure(true);return}
      const active=prepared??pack;
      const resolved=[active.root,...active.children].map(d=>d.definition);
      setRecord(undefined);
      run({
        caseId: sample?.id ?? "trial",
        runId: crypto.randomUUID(),
        startedAt: "",
        finishedAt: "",
        input: value,
        output: null,
        document: { ...root, definition: resolved[0] },
        references: resolved.slice(1),
        steps: [],
      });
    } catch (e) {
      fail((e as Error).message);
    }
  }
  const aside = panel ? (
    <aside data-wf-side-panel="" className="cw-work-panel ef-teach-trial">
      <header>
        <strong>教学试运行 · v{def.revision}</strong>
        {source && <button onClick={resetTrial}>返回输入</button>}
        <button onClick={() => show(false)}>关闭</button>
        {sample && (
          <select
            aria-label="试运行案例"
            value={selected}
            onChange={(e) => {
              resetTrial();
              select(+e.target.value);
              change({});
              block("");
            }}
          >
            {cases.map((c, i) => (
              <option key={c.id} value={i}>{c.name}</option>
            ))}
          </select>
        )}
      </header>
      <div className="rf" key={source?.runId ?? selected}>
        <small>独立试运行，不计入作业或成绩。</small>
        {source ? (
          <SubmissionTrial source={source} onTrace={setRecord} />
        ) : (
          <>
            {sample && <CaseInput input={fixed} schema={def.inputSchema} />}
            {(!sample || fields.length > 0) && (
              <div onBlurCapture={()=>check(true)}>
              <SchemaForm
                showValidation={checked}
                focusPointer={validation.issues[0]?.pointer}
                focusErrorRequest={attempt}
                label="启动输入"
                draftKind="run-input"
                modeToggle="none"
                schema={
                  sample
                    ? {
                        type: "object",
                        properties: Object.fromEntries(
                          fields.map((k) => [
                            k,
                            obj(def.inputSchema.properties)[k],
                          ]),
                        ),
                        required: fields,additionalProperties:false,
                      }
                    : def.inputSchema
                }
                value={input}
                onChange={change}
                onInvalid={block}
              />
              </div>
            )}
            {resources.length>0&&<>
              <small>仅使用本人的模型与工具，不会更改教学包。</small>
              <button onClick={()=>configure(true)}>{prepared?"更换试运行资源":"配置试运行资源"}</button>
              {setup&&<WorkflowTransfer api={browserApi()} request={{mode:"configure",pack:trialPack(),complete:true,trial:next=>{bind(next);fail("")},save:()=>{}}} close={()=>configure(false)}/>}
            </>}
            {checked && issue && <p role="alert">{issue}</p>}
            {error && <p role="alert">{error}</p>}
            {(!resources.length||prepared)&&<button
              className="rf-primary"
              onClick={() => void start()}
            >
              {issue ? "检查试运行输入" : "开始试运行"}
            </button>}
          </>
        )}
      </div>
    </aside>
  ) : null;
  return (
    <CanvasDialog title="工作流预览" close={close}>
      {owner ? (
        <LiveWorkflowEditor
          ownerId={owner}
          navigation={null}
          initial={root}
          forceReadOnly
          snapshotRun={record}
          frozenRefs={record ? undefined : references}
          snapshotControls={{
            source: "teaching",
            backLabel: "返回",
            actions: (
              <div className="cw-work-actions">
                {copy && <button onClick={copy}>复制到我的作品</button>}
                <button className="primary" onClick={() => show(!panel)}>
                  试运行
                </button>
              </div>
            ),
            panel: aside,
            panelOpen: panel,
            playback: false,
            showTrace: !!record,
            onHistory: () => show(true),
            onInspect: () => show(false),
          }}
          onBack={close}
          onOpen={() => {}}
        />
      ) : (
        <button onClick={close}>{error || "正在读取画布…"}</button>
      )}
    </CanvasDialog>
  );
}
