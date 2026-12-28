import { deployment } from "@/shared/browser/deploymentFeatures";
import { loadFileSelection, saveFileSelection } from "../../browser/localFiles";
import { obj, refs } from "../../domain/v2/files";
import {ConsentSummary, type RunPlan} from "../../browser/runConsent";
import { useEffect, useRef, useState } from "react";
import type { JsonSchema, JsonValue } from "../../domain/v2/types";
import { validateSchemaValue } from "../../domain/v2/validation";
import { InputReuseOmissions } from "./InputReuseOmissions";
import type { RunInputReuseOmission } from "./runInputReuse";
import type { RunPreflightIssue } from "./runPreflight";
import { escapePointer, putValue, resolveFormSchema, SchemaForm } from "./SchemaForm";
import { WorkflowDialog } from "./WorkflowDialog";

/**
 * The single run entry. Required startup input, inline startup checks and one Run button;
 * no separate preflight/rerun dialogs. The caller auto-saves dirty definitions on Run.
 */
export function RunPreparationDialog({ draftId, fileScope, schema, value, onChange, onInvalid, busy, dirty, inputInvalid, consent, confirmOutbound, warning, reuseNotice, omissions, issues = [], focusErrorRequest = 0, focusPointer = null, onCancel, onRun, onIssue, hasRun = false, fileBytesLimit }: {
  draftId: string;
  fileScope?: string;
  schema: JsonSchema;
  value: JsonValue;
  onChange: (value: JsonValue) => void;
  onInvalid: (message: string) => void;
  busy: boolean;
  dirty: boolean;
  inputInvalid: string;
  warning?: string;
  confirmOutbound?:boolean;
  consent?:RunPlan;
  /** Revision-mismatch hint when the input came from an older Run snapshot. */
  reuseNotice?: string;
  /** Snapshot fields that were not prefilled and still need a value. */
  omissions?: RunInputReuseOmission[];
  issues?: RunPreflightIssue[];
  focusErrorRequest?: number;
  focusPointer?: string | null;
  onCancel: () => void;
  onRun?: () => void;
  onIssue?: (issue: RunPreflightIssue) => void;
  /** A run is already active or finished: the one close action reads 关闭. */
  hasRun?: boolean;
  fileBytesLimit?: number;
}) {
  const [touched, setTouched] = useState(false);
  const [fileField, setFileField] = useState("");
  const [fileStatus, setFileStatus] = useState("");
  const [fileError, setFileError] = useState("");
  const [readingFile, setReadingFile] = useState(false);
  const latestInput = useRef({ value, onChange, inputInvalid });
  const fileRead = useRef<AbortController | undefined>(undefined);
  useEffect(() => { latestInput.current = { value, onChange, inputInvalid }; }, [value, onChange, inputInvalid]);
  useEffect(() => () => fileRead.current?.abort(), []);
  const changed = useRef(false);
  const [restoreMessage, setRestoreMessage] = useState("");
  const scope = deployment.workflowFileMode === "local" ? fileScope : undefined;
  useEffect(() => {
    if (!scope || changed.current || refs(latestInput.current.value).length) return;
    let mounted = true;
    void loadFileSelection(scope, schema).then(selection => {
      if (!mounted || changed.current || !Object.keys(selection).length) return;
      const current = latestInput.current;
      current.onChange({...obj(current.value), ...selection});
      setRestoreMessage("已恢复上次在本机选择的文件，请核对后运行。");
    }).catch(() => {
      if (mounted && !changed.current) setRestoreMessage("本机文件已清理或无法读取，请重新选择。");
    });
    return () => { mounted = false; };
  }, [scope, schema]);

  function editInput(next: JsonValue) {
    changed.current = true;
    setRestoreMessage("");
    setTouched(true);
    onChange(next);
    if (scope) void saveFileSelection(scope, schema, next).catch(() => setRestoreMessage("无法保存选择，刷新后需重新选择文件。"));
  }

  const validation = validateSchemaValue(schema, value);
  const valid = validation.valid && !inputInvalid;
  const hasDraft = Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length);
  const showIssue = !valid && !inputInvalid && (touched || focusErrorRequest > 0 || hasDraft);
  const fields = Object.keys(schema.properties ?? {}).length;
  const fileFields = Object.entries(schema.properties ?? {}).flatMap(([key, property]) => {
    if (!fileBytesLimit || !property || typeof property !== "object" || Array.isArray(property)) return [];
    const field = resolveFormSchema(property, schema);
    return field.type === "string" && field.const === undefined && field.enum === undefined
      ? [{ key, label: typeof field.title === "string" ? field.title : key }] : [];
  });
  const targetField = fileFields.some(field => field.key === fileField) ? fileField : fileFields[0]?.key;
  async function readFile(file: File, target: string) {
    if (!fileBytesLimit) return;
    const controller = new AbortController();
    fileRead.current?.abort();
    fileRead.current = controller;
    setReadingFile(true); setFileError(""); setFileStatus("");
    try {
      if (file.size > fileBytesLimit) throw new Error("文件大小超过此工作流的输入上限。");
      const buffer = await file.arrayBuffer();
      if (controller.signal.aborted) return;
      const content = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      if (content.includes("\0")) throw new Error("请选择 UTF-8 文本文件。");
      const current = latestInput.current;
      if (current.inputInvalid) throw new Error("请先修正当前输入，再选择文件。");
      const next = putValue(current.value, "/" + escapePointer(target), content);
      if (new TextEncoder().encode(JSON.stringify(next)).length > fileBytesLimit) throw new Error("文件与其他输入合计超过此工作流的输入上限。");
      current.onChange(next);
      setTouched(true);
      setFileStatus(`已将「${file.name}」的文本填入选中的输入字段。`);
    } catch (error) {
      if (!controller.signal.aborted) setFileError(error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "无法读取此文件，请选择 UTF-8 文本文件。");
    } finally {
      if (!controller.signal.aborted) setReadingFile(false);
    }
  }
  const closeLabel = busy || hasRun ? "关闭" : "取消";
  return <WorkflowDialog title="运行" error={inputInvalid === "请等待文件上传完成" ? undefined : inputInvalid || undefined} className="wf-run-dialog" onClose={onCancel} showClose={false}>
    {issues.length ? <section className="wf-run-check" aria-label="运行前检查"><strong>运行前还需要处理 {issues.length} 项</strong><ul>{issues.map(issue => <li key={issue.id}><button type="button" onClick={() => onIssue?.(issue)}><span>{issue.title}</span><small>{issue.detail}</small></button></li>)}</ul></section> : null}
    {reuseNotice ? <p role="status">{reuseNotice}</p> : null}
    {omissions?.length ? <InputReuseOmissions fields={omissions}/> : null}
    {targetField !== undefined ? <details className="wf-connection-card">
      <summary>从本机文件填写文本</summary>
      {fileFields.length > 1 ? <label>填入字段<select value={targetField} disabled={readingFile || busy} onChange={event => setFileField(event.target.value)}>
        {fileFields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
      </select></label> : <p className="wf-field-note">填入「{fileFields[0].label}」</p>}
      <label>选择 UTF-8 文本文件<input type="file" accept="text/*,.json,.jsonl,.md" disabled={readingFile || busy || Boolean(inputInvalid)} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void readFile(file, targetField);
      }}/></label>
      {fileError ? <p role="alert">{fileError}</p> : null}
      {fileStatus ? <p role="status">{fileStatus}</p> : null}
    </details> : null}
    {fields ? <SchemaForm draftId={draftId} draftKind="run-input" label="启动输入" modeToggle="link" schema={schema} value={value} onChange={editInput} onInvalid={onInvalid} showValidation={touched || focusErrorRequest > 0 || hasDraft} focusErrorRequest={focusErrorRequest} focusPointer={focusPointer} /> : <p className="wf-dialog-intro">这次运行不需要填写启动输入。</p>}
    {restoreMessage && <p role="status" className="wf-field-note">{restoreMessage}</p>}
    {showIssue ? <p role="alert">请先补齐或修正启动输入；当前不会创建运行。</p> : null}
    {dirty ? <p className="wf-field-note">当前修改会在运行前自动保存；保存失败不会启动运行。</p> : null}
    {consent ? <ConsentSummary plan={consent}/> : warning ? <p role="alert">{warning}</p> : null}
    <div className="wf-dialog-actions">
      <button type="button" onClick={onCancel}>{closeLabel}</button>
      {onRun && <button type="button" className="primary" disabled={!valid || busy || readingFile} onClick={onRun}>{busy ? "正在准备…" : confirmOutbound?"确认并运行":"运行"}</button>}
    </div>
  </WorkflowDialog>;
}
