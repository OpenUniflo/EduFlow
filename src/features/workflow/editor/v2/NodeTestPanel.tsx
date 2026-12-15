import {testSource} from "./testSource";
import {readOutputPointer} from "../../domain/v2/runData";
import {obj,refs} from "../../domain/v2/files";
import {reusableRunInput} from "./runInputReuse";
import { useEffect, useRef, useState } from "react";
import { browserFirstRelease } from "@/shared/browser/release";
import { browserNodeTestBlockReason } from "../../browser/browserNodeTest";
import { workflowApiV2 } from "../../application/v2/useWorkflowV2Controller";
import { ApiRequestError } from "@/shared/api/apiClient";
import { presentRequestFailure } from "./errorPresentation";
import type { WorkflowRunV2, JsonValue, WorkflowDefinitionV2, WorkflowNodeV2 } from "../../domain/v2/types";
import { SchemaForm } from "./SchemaForm";
import { validateSchemaValue } from "../../domain/v2/validation";
import { formatRunDuration } from "../../domain/v2/runSummary";
import { ReadableRunOutput, StructuredValue } from "./RunOutput";
import { RunValueList } from "./RunValueList";

export type TestResult = Awaited<ReturnType<typeof workflowApiV2.testNode>>;

function rawOutputText(value: JsonValue): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2) ?? ""; } catch { return String(value); }
}

/**
 * Result of one real node test. Writes use the same compact summary rows as
 * “运行数据”; the untouched node return stays available in a collapsed
 * “完整返回” section so nested tool payloads never dominate the workbench.
 */
export function NodeTestResult({ node, result, elapsed }: { node: WorkflowNodeV2; result: TestResult; elapsed: number | null }) {
  const writes = result.writes && typeof result.writes === "object" && !Array.isArray(result.writes) ? result.writes : undefined;
  const writeCount = writes ? Object.keys(writes).length : 0;
  return <section className="wf-test-result" aria-label="节点测试结果">
    <header><strong>测试结果</strong><span>{elapsed === null ? "" : `耗时 ${formatRunDuration(elapsed)}${result.usageTokens === undefined ? "" : ` · ${result.usageTokens} Token`}`}</span></header>
    {node.type === "core.llm" ? <ReadableRunOutput value={result.output} text={typeof result.output === "string" ? result.output : JSON.stringify(result.output, null, 2)} /> : null}
    <section className="wf-run-data-block wf-test-writes">
      <header className="wf-run-data-block-head"><span aria-hidden="true" className="wf-run-data-accent" /><div><h3>写入的数据</h3><p>{writeCount ? `这条测试写入流程数据的字段 · ${writeCount} 项` : "这条测试没有写入流程数据"}</p></div></header>
      {writeCount && writes ? <RunValueList value={writes} layout="stacked" emptyText="没有写入。"/> : <p className="wf-test-write-empty">没有写入。</p>}
    </section>
    <details className="wf-test-raw"><summary>完整返回</summary>{result.output === undefined ? <p>没有返回内容。</p> : <pre>{rawOutputText(result.output)}</pre>}</details>
    <details><summary>测试前后流程数据</summary><h4>测试前</h4><StructuredValue value={result.stateBefore} /><h4>测试后</h4><StructuredValue value={result.stateAfter} /></details>
  </section>;
}

/**
 * Real node test. The parent supplies the latest run input/state as starting values; the user can
 * edit them, and the active runtime tests only the selected node.
 */
export function NodeTestRunner({ history=[],graphPath=[],definition, node, environmentRef, input, initialState, blocked = false, blockedReason, variableEnvironmentId, toolMayWrite = true }: {history?:WorkflowRunV2[];graphPath?:string[];definition: WorkflowDefinitionV2; node: WorkflowNodeV2; environmentRef: string; input: JsonValue; initialState?: JsonValue; blocked?: boolean; blockedReason?: string; variableEnvironmentId?: string; toolMayWrite?: boolean }) {
  const [state, setState] = useState<JsonValue>(() => initialState ?? definition.state.initial);
  const [testInput, setTestInput] = useState(input);
  const [source,changeSource]=useState("recent");
  const [expanded,expand]=useState(false);
  const compatible=history.filter(r=>r.workflowId===definition.workflowId&&r.revision===definition.revision&&!["running","queued"].includes(r.status));
  const depends=Object.values(node.inputs) .map(b=>b.source==="state"?b.pointer.split("/")[1]?.replace(/~1/g,"/").replace(/~0/g,"~"):undefined).filter(Boolean);
  const missing=Object.values(node.inputs).filter(b=>b.source==="state"&&b.onMissing.mode==="error"&&readOutputPointer(state,b.pointer)===undefined);
  const partialState=!expanded&&depends.length>0;
  const visibleState=partialState?Object.fromEntries(Object.entries(obj(state)).filter(([key])=>depends.includes(key))):state;
  function changeState(next:JsonValue){
    if(!partialState){setState(next);return}
    const other=Object.entries(obj(state)).filter(([key])=>!depends.includes(key));
    setState({...Object.fromEntries(other),...obj(next)});
  }
  const filtered={...definition.state.schema,...(Array.isArray(definition.state.schema.required)?{required:definition.state.schema.required.filter(k=>depends.includes(String(k)))}:{}),properties:Object.fromEntries(Object.entries(obj(definition.state.schema.properties)).filter(([key])=>depends.includes(key)))};
  async function useSource(id:string){
    changeSource(id);setError("");setResult(null);setConfirmed(false);setInvalidState("");setInvalidInput("");
    if(id==="manual"){setState(definition.state.initial);setTestInput({});return}
    if(id==="recent"){setState(initialState??definition.state.initial);setTestInput(input);return}
    const chosen=compatible.find(r=>r.runId===id);
    if(!chosen)return;
    setBusy(true);
    try{
      const steps=(await workflowApiV2.steps(id)).items;
      setTestInput(reusableRunInput(chosen).input);
      setState(testSource(definition,node,steps,graphPath));
    }catch{changeSource("manual");setTestInput({});setState(definition.state.initial);setError("未能读取本次运行，请重新选择。")}
    finally{setBusy(false)}
  }
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [invalidInput, setInvalidInput] = useState("");
  const [invalidState, setInvalidState] = useState("");
  const inputValid = validateSchemaValue(definition.inputSchema, testInput).valid;
  const stateValid = validateSchemaValue(definition.state.schema, state).valid;

  if (["core.start", "core.end"].includes(node.type)) return null;
  if (node.type.startsWith("control.") || node.type === "core.subgraph") return <p className="wf-test-note">控制流和子图请运行整个工作流验证。</p>;

  const browserReason = browserFirstRelease ? browserNodeTestBlockReason(node) : undefined;
  if (browserReason) return <p className="wf-test-note">{browserReason}</p>;
  async function test(upstream=false) {
    if(upstream&&!window.confirm("从入口执行到当前节点之前。可能调用模型和只读服务，产生费用。继续吗？"))return;
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    if (browserFirstRelease) setConfirmed(false);
    setBusy(true); setError(""); setResult(null); setElapsed(null);
    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const response = await workflowApiV2.testNode({ ...(upstream?{upstream:true}:{}),workflowId: definition.workflowId, baseRevision: definition.revision, definition, nodeId: node.id, input: testInput, state, environmentRef, confirmExternalEffect: confirmed }, request.signal, variableEnvironmentId);
      request.signal.throwIfAborted();
      if (active.current === request) {
        if(upstream){setState(response.stateAfter);changeSource("upstream");setInvalidState("")}
        else setResult(response)
      }
    } catch (reason) {
      if (active.current === request) setError(request.signal.aborted ? "已停止本次节点测试。" : reason instanceof ApiRequestError ? presentRequestFailure(reason.code, reason.status) : reason instanceof Error ? reason.message : "测试没有完成。请检查配置与网络后重试。");
    } finally {
      const finished = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (active.current === request) {
        active.current = null;
        setElapsed(Math.max(0, finished - started));
        setBusy(false);
      }
    }
  }

  return <div className="wf-test-runner">
    {browserFirstRelease&&<div className="wf-test-source">
      <label>测试数据来源<select value={source} disabled={busy} onChange={e=>void useSource(e.target.value)}>
        <option value="recent">当前输入与最近执行数据</option>
        {source==="upstream"&&<option value="upstream">已重新运行上游</option>}
        {compatible.map(r=><option key={r.runId} value={r.runId}>{refs(reusableRunInput(r).input).map(f=>f.name).join("、")} · {new Date(r.createdAt).toLocaleString()}</option>)}
        <option value="manual">手动填写</option>
      </select></label>
      {missing.map((b,i)=>{if(b.source!=="state")return null;const field=b.pointer.slice(1).split("/")[0];const writer=definition.nodes.find(n=>n.writes[field]!==undefined);return <small key={i}>缺少 {field} {writer?" · 来自「"+writer.label+"」":" · 请在下方填写"}</small>})}
      {depends.length>0&&<button type="button" disabled={busy||!inputValid||!!invalidInput||blocked} onClick={()=>void test(true)}>运行到此节点之前</button>}
    </div>}
    <div className="wf-test-field"><div className="wf-test-label">测试输入 <small>仅供本次测试，可修改</small></div>
      <SchemaForm label="测试输入" draftKind="run-input" prefix={`test-input-${node.id}`} schema={definition.inputSchema} value={testInput} onChange={setTestInput} onInvalid={setInvalidInput} />
    </div>
    <details className="wf-test-state" open={depends.length>0}><summary>流程数据测试值</summary>
    {depends.length>0&&<button type="button" onClick={()=>expand(!expanded)}>{expanded?"仅显示本节点所需字段":"查看全部字段"}</button>}
    <SchemaForm label="流程数据测试值" draftKind="run-input" prefix={`test-state-${node.id}`} schema={partialState?filtered:definition.state.schema} value={visibleState} onChange={changeState} onInvalid={setInvalidState} /></details>
    {["core.tool", "core.tool_dispatch"].includes(node.type) && (!browserFirstRelease || toolMayWrite) ? <label className="wf-v2-checkbox wf-test-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>允许本次测试调用工具，可能修改外部数据。</span></label> : null}
    <button type="button" className="primary wf-test-run" disabled={busy || blocked || Boolean(blockedReason) || !environmentRef || !inputValid || !stateValid || Boolean(invalidInput || invalidState)} onClick={() => void test()}>{busy ? "正在测试…" : "测试这个节点"}</button>
    {busy && browserFirstRelease ? <button type="button" onClick={() => active.current?.abort()}>停止测试</button> : null}
    <small className="wf-test-note">{browserFirstRelease
      ? (["core.llm", "core.tool"].includes(node.type) ? "通过浏览器真实调用，结果仅显示在本次测试。" : "在浏览器执行，结果仅显示在本次测试。")
      : "会真实调用模型或工具，并消耗一次调用。"}</small>
    {blockedReason ? <p role="status" className="wf-test-block-reason">先修复本节点：{blockedReason}</p> : blocked ? <p role="status">请先完成未应用的配置编辑。</p> : null}
    {error ? <p role="alert" className="wf-test-error">{error}</p> : null}
    {result?.recovery&&<p role="status">{result.recovery.message} · {result.recovery.mode==="failure"?"已转失败分支":"返回暂不可用"}</p>}
    {result ? <NodeTestResult node={node} result={result} elapsed={elapsed}/> : null}
  </div>;
}
