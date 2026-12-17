import { matchReplies, toolValue, ToolReplies } from "./ToolReplies";
import { tableColumns } from "./resultRows";
import {asAsset} from "./ResultAssets";
import {PresentedValue} from "./PresentedValue";
import {isRef} from "../../domain/v2/files";
import {FileList} from "./FileInput";
import type { ResultPresentation } from "@/shared/workflow/resultPresentation";
import type { AssignmentWorkflowSnapshot } from "@/shared/learning/assignmentAttempt";
import type { JsonSchema, JsonValue, WorkflowEventV2, WorkflowRunV2, WorkflowStepV2 } from "../../domain/v2/types";
import { summaryFields } from "./executionPresentation";
import { externalEffectNotice, toolActivities } from "./toolActivity";

function record(value: JsonValue | undefined) { return value && typeof value === "object" && !Array.isArray(value) ? value : undefined; }

/** Tool data remains text/data; HTML and scripts are never interpreted as markup. */
export function StructuredValue({ value, depth = 0 }: { value: JsonValue; depth?: number }) {
  if(isRef(value))return <FileList value={value}/>;
  if (value === null) return <span>空值</span>;
  if (typeof value !== "object") return <span className="wf-data-text">{typeof value === "boolean" ? value ? "是" : "否" : String(value)}</span>;
  // Deep payloads collapse to one readable JSON block instead of narrowing the
  // key column again at every nesting level.
  if (depth >= 2) return <details><summary>展开详细数据</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
  if (Array.isArray(value)) return value.length ? <ol className="wf-data-list">{value.map((item, index) => <li key={index}><StructuredValue value={item} depth={depth + 1}/></li>)}</ol> : <span>空列表（[]）</span>;
  return Object.keys(value).length ? <dl className="wf-data-fields">{Object.entries(value).map(([key, item]) => <div key={key}><dt title={key}>{key}</dt><dd><StructuredValue value={item} depth={depth + 1}/></dd></div>)}</dl> : <span>无字段</span>;
}

export function readableAnswer(value: JsonValue | undefined, depth=0): string | undefined {
  if(depth>5)return undefined;
  const item=record(value);
  if(item?.role==="assistant"&&Array.isArray(item.content))return item.content.map(block=>typeof block==="string"?block:String(record(block)?.text??"")).join("\n")||undefined;
  if(Array.isArray(value)){for(const entry of [...value].reverse()){const answer=readableAnswer(entry,depth+1);if(answer)return answer;}return undefined;}
  if(!item)return undefined;
  for(const key of ["final_answer","answer","messages","result","response"]){const child=item[key];if(typeof child==="string"&&["final_answer","answer"].includes(key))return child;const answer=readableAnswer(child,depth+1);if(answer)return answer;}
  return undefined;
}
export function ReadableRunOutput({ value, text }: { value: JsonValue | undefined; text: string }) {
  const answer=readableAnswer(value);
  if(value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length)return <p>本次图输出未返回字段。节点仍可能更新了流程数据，可在执行详情中查看；需要返回数据时，请在图设置中配置图输出映射。</p>;
  return answer!==undefined?<div className="wf-answer-text">{answer}</div>:value!==null&&typeof value==="object"?<StructuredValue value={value}/>:<>{text}</>;
}

type ResultField = { mode?:string; name: string; label: string; value: JsonValue };
export type PresentedResult = { text: string; preview: string; plain?:boolean; direct?:JsonValue; rows?: JsonValue[]; fields?: ResultField[] };

function fieldText(value: JsonValue): string {
  if (value === null) return "空值";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (Array.isArray(value) && value.length && value.every((v): v is Record<string, JsonValue> => !!record(v))) {
    const columns = tableColumns(value);
    return value.map((row, i) => {
      const parts = columns.filter(k => Object.prototype.hasOwnProperty.call(row, k))
        .map(k => `${k}：${fieldText(row[k])}`);
      return `${i + 1}. ${parts.join("\n") || "无字段"}`;
    }).join("\n");
  }
  if (Array.isArray(value)) return value.length ? value.map((item, index) => `${index + 1}. ${fieldText(item)}`).join("\n") : "空列表（[]）";
  if (typeof value === "object") return Object.entries(value).map(([key, item]) => `${key}：${fieldText(item)}`).join("\n") || "无字段";
  return String(value);
}

export function presentRunResult({ value, status, statusText, presentation, schema, legacyStepAnswer }: {
  value: JsonValue | undefined;
  status: string;
  statusText: string;
  presentation?: ResultPresentation;
  schema?: JsonSchema;
  legacyStepAnswer?: string;
}): PresentedResult {
  const message = (text: string) => ({ text, preview: text });
  if (status !== "success" || presentation?.mode === "status") return message(statusText);
  const object = record(value);
  if (presentation?.mode === "text") {
    const text = object && Object.prototype.hasOwnProperty.call(object, presentation.field) ? object[presentation.field] : undefined;
    return {...message(typeof text === "string" && text.trim() ? text : "本次运行没有返回所选结论。"),plain:true};
  }
  if (!presentation) {
    if (object && (isRef(value) || asAsset(value,"auto") || typeof object.title==="string" && (object.content||object.description||object.url))) {
      return {text:fieldText(object),preview:String(object.title??object.name??"附件"),direct:object};
    }
    const answer = readableAnswer(value);
    if (answer?.trim()) return message(answer);
    if (typeof value === "string" && value.trim()) return message(value);
    if (Array.isArray(value)) return {text:fieldText(value), preview:"列表 · "+value.length+" 条", rows:value};
    if ((!object || !Object.keys(object).length) && legacyStepAnswer) return message(legacyStepAnswer);
  }
  const keys = presentation?.mode === "fields" ? presentation.fields : presentation?[presentation.field]:Object.keys(object ?? {}).sort();
  const properties = record(schema?.properties);
  const fields = keys.flatMap(name => object && Object.prototype.hasOwnProperty.call(object, name)
    ? [{ ...(presentation&&presentation.mode!=="fields"?{mode:presentation.mode}:{}),name, label: String(record(properties?.[name])?.title || name), value: object[name] }]
    : []);
  if (fields.length) return {
    text: fields.map(field => `${field.label}：${fieldText(field.value)}`).join("\n"),
    preview: fields.map(field => `${field.label}：${Array.isArray(field.value) ? field.value.length+" 条" : fieldText(field.value).replace(/\s+/g, " ")}`).join(" · "),
    fields,
  };
  if (presentation?.mode === "fields") return message("本次运行没有返回所选字段。");
  if (presentation) return message("本次运行没有返回所选展示字段。");
  if (value === null || value === undefined || object) return message(statusText);
  return message(fieldText(value));
}

export function FinalRunResult({ result, steps=[] }: { result: PresentedResult; steps?:WorkflowStepV2[] }) {
  const present=(value:JsonValue,mode?:string)=>{
    const replies=(!mode||mode==="auto"||mode==="structured") && matchReplies(value,steps);
    return replies?<ToolReplies replies={replies}/>:<PresentedValue value={value} mode={mode} fallback={<StructuredValue value={value}/>}/>;
  };
  if(result.plain)return <div className="wf-answer-text">{result.text}</div>;
  if(result.direct!==undefined)return <PresentedValue value={result.direct} fallback={<StructuredValue value={result.direct}/>}/>;
  if (result.rows) return present(result.rows);
  return result.fields
    ? <dl className="wf-data-fields">{result.fields.map(field => <div key={field.name}><dt>{field.label}</dt><dd>{present(field.value,field.mode)}</dd></div>)}</dl>
    : <div className="wf-answer-text"><PresentedValue value={result.text} fallback={result.text}/></div>;
}

export function FrozenRunResult({ snapshot }: { snapshot: AssignmentWorkflowSnapshot }) {
  return <FinalRunResult result={presentRunResult({
    value: snapshot.output as JsonValue | undefined,
    schema: snapshot.definition?.outputSchema as JsonSchema | undefined,
    status: "success",
    statusText: "已完成",
    presentation: snapshot.resultPresentation,
  })}/>;
}

export function ToolStepOutput({ step }: { step: WorkflowStepV2 }) {
  const messages = record(step.output)?.toolMessages;
  const calls = record(step.input)?.toolCalls;
  if (!Array.isArray(messages)) return step.output === undefined ? null : <section aria-label="步骤输出"><h4>步骤输出 · 第 {step.invocation} 次调用</h4><ReadableRunOutput value={step.output} text={typeof step.output==="string"?step.output:""}/></section>;
  return <section aria-label="实际工具返回">{messages.map((message, index) => {
    const item = record(message); const call = Array.isArray(calls) ? calls.map(record).find(candidate => candidate?.id === item?.toolCallId) : undefined;
    const blocks = Array.isArray(item?.content) ? item.content : [];
    return <article key={typeof item?.id === "string" ? item.id : index}><h4>{typeof call?.name === "string" ? call.name : "工具"} · 第 {step.invocation} 次调用 · 实际返回</h4>{step.input !== undefined ? <small className="wf-record-summary">输入摘要：{summaryFields(step.input)}</small> : null}{blocks.map((block, blockIndex) => {
      const text = record(block)?.text;
      if (typeof text !== "string") return <p key={blockIndex}>此返回不是文本，请查看步骤技术详情。</p>;
      const value = toolValue(text);
      return <StructuredValue key={blockIndex} value={value}/>;
    })}</article>;
  })}</section>;
}

type RunActivityProps = { run: WorkflowRunV2; events: WorkflowEventV2[]; complete: boolean };
export function RunEffectNotice({ run, events, complete }: RunActivityProps) {
  const terminal = ["success", "failed", "cancelled", "continued"].includes(run.status);
  const notice = terminal ? externalEffectNotice(run, events, complete) : "";
  return notice ? <p role={run.status === "success" ? "status" : "alert"} className="wf-v2-notice warning">{notice}</p> : null;
}

export function RunToolActivity({ run, events, complete, revealResults = false, steps = [] }: RunActivityProps & { revealResults?: boolean; steps?: WorkflowStepV2[] }) {
  const calls = toolActivities(run.runId, events);
  if (!calls.length && complete) return null;
  const terminal = ["success", "failed", "cancelled", "continued"].includes(run.status);
  const statuses = { running: "执行中，结果待确认", success: "已执行成功", failed: "执行失败", skipped: "未开始（前项失败后跳过）" };
  return <section aria-label="工具执行记录"><h3>实际工具执行</h3>
    {!calls.length ? <p>正在读取工具执行记录…</p> : <ol>{calls.map((call, index) => { const step = steps.find(item => item.stepId === call.stepId); return <li key={call.key}><strong>{call.toolRef ?? `工具调用 ${index + 1}`}{step ? ` · 第 ${step.invocation} 次调用` : ""} · {terminal && call.status === "running" ? "调用已开始，结果未确认" : statuses[call.status]}</strong>{call.legacyUnverified ? <p>调用成功；旧记录仅确认调用完成，未记录可验证的外部写入事实，可能有外部变更，请核对。</p> : call.effect === "confirmed" ? <p>外部写入已成功，流程失败或取消不会自动撤回。</p> : call.effect === "unknown" ? <p>{call.status === "success" ? "调用成功；未确认外部写入，可能有外部变更，请核对。" : "外部影响尚未确认，请核对后再运行。"}</p> : null}{call.result !== undefined ? <details open={revealResults || undefined}><summary>查看实际返回</summary><StructuredValue value={call.result}/></details> : null}<details><summary>工具调用身份</summary><small>Step {call.stepId} · {call.toolCallId}</small>{step ? <small className="wf-record-summary">输入摘要：{summaryFields(step.input)}</small> : null}</details></li>; })}</ol>}
  </section>;
}
