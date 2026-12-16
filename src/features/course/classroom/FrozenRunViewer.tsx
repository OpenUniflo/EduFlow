import {AdvicePanel} from "@/features/workflow/editor/v2/AdvicePanel";
import { isLocalFileUsed } from "@/features/workflow/domain/v2/files";

function displayInput(value: JsonValue): JsonValue {
  if (isLocalFileUsed(value)) return "已使用本机文件（未提交原件）";
  if (Array.isArray(value)) return value.map(displayInput);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, displayInput(v)]));
  return value;
}
import { useEffect, useMemo, useRef, useState, useLayoutEffect, type ReactNode } from "react";
import { Background, Controls, MiniMap, ReactFlow, MarkerType, Panel, useReactFlow, useViewport, type ReactFlowInstance, type Edge } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Focus, Minus, Plus } from "lucide-react";
import { WorkflowNode, type CanvasNode } from "@/features/workflow/editor/v2/WorkflowGraph";
import { snapshotNodes } from "@/features/workflow/editor/v2/snapshotNodes";
import { createEditorV2 } from "@/features/workflow/domain/v2/factory";
import { sendTargetRelations } from "@/features/workflow/domain/v2/sendProjection";
import "@/features/workflow/editor/v2/workflowV2.css";
import { presentRunResult, StructuredValue } from "@/features/workflow/editor/v2/RunOutput";
import { nodeTypeLabel } from "@/features/workflow/domain/v2/authoring";
import { durationText } from "./client";
import { practiceMetrics, type PracticeRun } from "./model";
import type {
  JsonValue,
  WorkflowDefinitionV2,
} from "@/features/workflow/domain/v2/types";
import { RunDetailsPanel } from "@/features/workflow/editor/v2/RunDetailsPanel";
import { RunFeedback, FeedbackSteps, savedResultView } from "@/features/workflow/editor/v2/RunFeedback";
import type { ResultPage } from "@/features/workflow/editor/v2/WorkflowWorkspace";
const types = { workflowV2: WorkflowNode };
type SummaryProps = {
  run:PracticeRun; locate?:(id:string)=>void; review?:ReactNode; input?:ReactNode;
  playback?:()=>void; source?:string;
};
export function RunSummary(props:SummaryProps) {
  return <SnapshotResult key={props.run.runId} {...props}/>;
}
function SnapshotResult({run, review, locate, input, playback, source="案例运行"}:SummaryProps) {
  const [page,select]=useState<ResultPage>("output");
  const [copy,notice]=useState("");
  useEffect(()=>{
    if(!copy)return;
    const timer=window.setTimeout(()=>notice(""),2400);
    return ()=>window.clearTimeout(timer);
  },[copy]);
  const result=useMemo(()=>presentRunResult({
    value:run.output,status:"success",statusText:"运行成功",
    presentation:run.document.editor.resultPresentation,schema:run.document.definition.outputSchema,
  }),[run]);
  const record=savedResultView(run);
  const recovery=run.steps.find(s=>s.recovery)?.recovery;
  return <div className="rd-snapshot">
    <RunDetailsPanel page={page} select={select}>
      <div hidden={page!=="output"}>
        <RunFeedback record={record} source={source}
          status={recovery?"已完成 · "+recovery.message+(recovery.mode==="failure"?"，已转失败分支":"，已记录不可用"):"运行成功"}
          result={result} loading={false} detail steps={run.steps} definition={run.document.definition}
          references={run.references} inputLocked currentRevision={record.revision}
          input={<details><summary>案例输入 · 保存版本 {record.revision}</summary>{input??<StructuredValue value={displayInput(run.input)}/>}</details>}
          environment={<p>工作流 v{record.revision} · 只读快照 · 执行环境未记录</p>}
          actions={null} copyNotice={copy&&<span role="status">{copy}</span>}
          onCopy={async()=>{try{await navigator.clipboard.writeText(result.text);notice("已复制可读结果。")}catch{notice("复制失败，请手动选择文字。")}}}/>
      </div>
      {page==="steps"&&<div>{playback&&run.steps.length>0&&<button type="button" onClick={playback}>查看执行步骤</button>}
        <FeedbackSteps definition={run.document.definition} steps={run.steps}/></div>}
      {page==="review"&&<>{review}<AdvicePanel identity={run.runId} definition={run.document.definition}
        steps={run.steps} status="success" output={run.output} locate={locate}/></>}
    </RunDetailsPanel>
  </div>;
}
export function ResourceUsage({ run }: { run: PracticeRun }) {
  const m = practiceMetrics([run]);
  return (
    <div className="cw-usage"><dl className="cw-metrics" aria-label="执行指标">
      <div><dt>执行步骤</dt><dd>{run.steps.length}</dd></div>
      <div><dt>总耗时</dt><dd>{durationText(m.medianMs)}</dd></div>
      <div><dt>模型调用</dt><dd>{m.calls} 次</dd></div>
      <div><dt>Token</dt><dd>{m.tokens ?? "未提供"}{m.missingReceipts && m.tokens !== null ? "（部分）" : ""}</dd></div>
    </dl><details>
      <summary>
        用量明细
      </summary>
      <p>
        从开始到结束：{durationText(m.medianMs)}。
        {m.calls === 0
          ? "此次运行全部由计算节点完成。"
          : m.missingReceipts
            ? "部分调用没有返回用量。"
            : "用量来自本次运行的模型回执。"}
      </p>
      {run.steps
        .filter((s) => s.modelUsage)
        .map((s) => (
          <p key={s.stepId}>
            {s.modelUsage?.model ?? "模型"} · 输入{" "}
            {s.modelUsage?.inputTokens ?? "未提供"} / 输出{" "}
            {s.modelUsage?.outputTokens ?? "未提供"} Token
          </p>
        ))}
    </details></div>
  );
}
function Value({ value }: { value: unknown }) {
  return (
    <pre>
      {value === undefined
        ? "此版本未记录"
        : typeof value === "string"
          ? value
          : JSON.stringify(value, null, 2)}
    </pre>
  );
}
function embedded(
  value: JsonValue | undefined,
): WorkflowDefinitionV2 | undefined {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    value.schemaVersion === "2.0" &&
    Array.isArray(value.nodes)
  )
    return value as unknown as WorkflowDefinitionV2;
}
export function FrozenRunViewer({run, example=false, context, runPicker, trial}: {
  run: PracticeRun; example?: boolean; context?: string; runPicker?: ReactNode; trial?: ReactNode;
}) {
  const [expanded, expand] = useState(false);

  const frame = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [showResult, setShowResult] = useState(true);
  useLayoutEffect(() => {
    const dialog = frame.current;
    if (!dialog) return;
    if (expanded) {
      dialog.close();
      dialog.showModal();
      trigger.current?.focus();
    } else dialog.setAttribute("open", "");
    return () => { if(dialog.open) dialog.close(); };
  }, [expanded]);
  function collapse() {

    expand(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  return (
    <dialog ref={frame} aria-label={example ? "示例工作流" : "提交的工作流"} onCancel={event=>{event.preventDefault();collapse();}} className={"cw-snapshot"+(expanded?" cw-expanded":"")}>
      <header>
        <div><h2>{run.document.definition.name}</h2>{context && <small>{context}</small>}</div>
        <div className="cw-run-tools">{runPicker}{!expanded&&!example&&<button aria-expanded={showResult} onClick={()=>setShowResult(!showResult)}>运行结果</button>}{trial}
          <button ref={trigger} onClick={()=>expanded?collapse():expand(true)} aria-expanded={expanded}>{expanded?"收起画布":"查看完整设计"}</button>
        </div>
      </header>
      {showResult&&!expanded&&!example&&<RunSummary run={run} />}
      <FrozenGraph key={run.runId} run={run} example={example} />
    </dialog>
  );
}

const fitOptions = { maxZoom: 1.15, padding: 0.18 };
function CanvasZoom() {
  const flow = useReactFlow();
  const {zoom} = useViewport();
  return <Panel position="bottom-left" className="cw-canvas-zoom">
    <button aria-label="缩小" onClick={() => void flow.zoomOut()}><Minus/></button><span>{Math.round(zoom * 100)}%</span>
    <button aria-label="放大" onClick={() => void flow.zoomIn()}><Plus/></button>
    <button aria-label="适配全图" onClick={() => void flow.fitView(fitOptions)}><Focus/></button>
  </Panel>;
}
export function FrozenGraph({run, example = false, immersive = false}: {run: PracticeRun; example?: boolean; immersive?:boolean}) {
  const flow = useRef<ReactFlowInstance<CanvasNode, Edge> | null>(null);
  const [tab, setTab] = useState<"design" | "execution">(example ? "design" : "execution");
  const [cursor, setCursor] = useState(-1);
  const [playing, play] = useState(false);
  const root = run.document.definition;
  const [path, setPath] = useState<string[]>([]),
    [selected, select] = useState(""),
    [visit, pick] = useState(0);
  useEffect(() => { play(false); setCursor(-1); pick(0); }, [run.runId]);
  const goToStep = (index: number) => {
    const step = run.steps[index];
    if (!step) return;
    const branch = step.graphPath ?? [];
    setCursor(index);
    setPath(branch);
    select(step.nodeId);
    pick(run.steps.slice(0,index).filter(s => s.nodeId === step.nodeId && (s.graphPath ?? []).join("/") === branch.join("/")).length);
    setTab("execution");
  };
  useEffect(() => {
    if (!playing) return;
    if (cursor >= run.steps.length - 1) { play(false); return; }
    const timer = window.setTimeout(() => goToStep(cursor + 1), 950);
    return () => clearTimeout(timer);
  }, [playing, cursor, run.steps]);
  let graph = root;
  for (const call of path) {
    const node = graph.nodes.find((n) => n.id === call);
    const ref = node?.config.workflowRef;
    const target =
      embedded(node?.config.graph) ??
      embedded(node?.config.definition) ??
      (ref && typeof ref === "object" && !Array.isArray(ref)
        ? run.references.find(
            (d) =>
              d.workflowId === ref.workflowId && d.revision === ref.revision,
          )
        : undefined);
    if (!target) break;
    graph = target;
  }
  const current = graph.nodes.find((n) => n.id === selected);
  const layout = path.length
    ? run.document.editor.graphs?.[path.join("/")]
    : run.document.editor;
  const pathKey = path.join("/");
  const [sizes, setSizes] = useState<Record<string, {width: number; height: number}>>({});
  const visited = useMemo(()=>new Set(run.steps.filter(s=>(s.graphPath ?? []).join("/")===pathKey).map(s=>s.nodeId)),[run.steps,pathKey]);
  const nodes = useMemo(
    () =>
      snapshotNodes({
        definition: graph,
        editor: { ...createEditorV2(graph), ...layout },
      }).map((n) => ({ ...n, measured: sizes[JSON.stringify([pathKey, n.id])], selected: n.id === current?.id, data:{...n.data,status:example ? undefined : visited.has(n.id) ? "completed" : undefined, statusText:example ? "示例设计" : visited.has(n.id) ? "已执行" : "未执行"} })),
    [graph, layout, current?.id, visited, example, sizes, pathKey],
  );
  const edges = useMemo(
    () =>
      [...graph.transitions, ...sendTargetRelations(graph)].map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        sourceHandle: e.outlet,
        targetHandle: "target-" + e.id,
        markerEnd: { type: MarkerType.ArrowClosed },
      })),
    [graph],
  );
  const visits = run.steps.filter(
    (v) =>
      v.nodeId === current?.id &&
      (v.graphPath ?? []).join("/") === path.join("/"),
  );
  const step = visits[visit] ?? visits[0];
  const ref = current?.config.workflowRef;
  const sub =
    embedded(current?.config.graph) ??
    embedded(current?.config.definition) ??
    (ref && typeof ref === "object" && !Array.isArray(ref)
      ? run.references.find(
          (d) => d.workflowId === ref.workflowId && d.revision === ref.revision,
        )
      : undefined);
  return <>
      {!example && run.steps.length > 0 && <div className="cw-playback">
        <button onClick={()=>{if(playing){play(false);return;} if(cursor < 0 || cursor >= run.steps.length-1)goToStep(0);play(true);}}>{playing?"暂停回放":"回放本次运行"}</button>
        <button aria-label="上一步" disabled={cursor<=0} onClick={()=>{play(false);goToStep(cursor-1);}}>‹</button>
        <span>{cursor>=0 ? (cursor+1)+" / "+run.steps.length : run.steps.length+" 个执行步骤"}</span>
        <button aria-label="下一步" disabled={cursor>=run.steps.length-1} onClick={()=>{play(false);goToStep(cursor+1);}}>›</button>
      </div>}
      <div className="cw-inspection">
        <label className="cw-node-locate"><span>定位节点</span> <select aria-label="查看节点" value={current?.id ?? ""} onChange={e=>{ const id = e.target.value;
          select(id); pick(0);
          const node = flow.current?.getNode(id);
          if (node && immersive) void flow.current?.setCenter(node.position.x + (node.measured?.width ?? 0) / 2,
            node.position.y + (node.measured?.height ?? 0) / 2, {zoom: Math.max(.85, flow.current.getZoom())}); }}>
          <option value="">选择节点</option>{graph.nodes.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}
        </select></label>
        <div className={"cw-canvas" + (immersive ? " wf-unified" : "")}>
          <ReactFlow<CanvasNode, Edge>
            key={graph.workflowId + ":" + graph.revision + ":" + pathKey}
            nodes={nodes}
            edges={edges}
            nodeTypes={types}
            fitView
            fitViewOptions={fitOptions}
            onInit={instance => { flow.current = instance; }}
            onNodesChange={changes => {
              for (const change of changes) {
                if (change.type !== "dimensions" || !change.dimensions) continue;
                const key = JSON.stringify([pathKey, change.id]);
                const size = change.dimensions;
                setSizes(previous => previous[key]?.width === size.width && previous[key]?.height === size.height
                  ? previous : {...previous, [key]: size});
              }
            }}
            nodesDraggable={false}
            nodesConnectable={false}
            deleteKeyCode={null}
            onPaneClick={()=>select("")}
            onNodeClick={(_, n) => {
              select(n.id);
              pick(0);
            }}
          >
            <Background />
            {immersive ? <CanvasZoom/> : <Controls showInteractive={false} />}
            <MiniMap pannable zoomable nodeColor="var(--brand-soft)" nodeStrokeColor="var(--brand)" nodeStrokeWidth={2}/>
          </ReactFlow>
        </div>
        {path.length > 0 && (
          <button className="cw-up-graph"
            onClick={() => {
              setPath(path.slice(0, -1));
              select("");
              pick(0);
            }}
          >
            返回上级工作流
          </button>
        )}
        {current && (
          <div className="cw-inspector">
            <header>
              <strong>{current.label}</strong>
              <button aria-label="关闭节点详情" onClick={()=>select("")}>关闭</button>
              {sub && (
                <button
                  onClick={() => {
                    setPath([...path, current.id]);
                    select("");
                    pick(0);
                  }}
                >
                  打开子工作流
                </button>
              )}
            </header>
            <nav className="cw-segments" aria-label="节点详情视图">
              <button aria-pressed={tab==="design"} onClick={()=>setTab("design")}>节点设计</button>
              <button aria-pressed={tab==="execution"} onClick={()=>setTab("execution")}>本次执行</button>
            </nav>
            {tab==="design" ? <section className="cw-node-design">
              <h3>{nodeTypeLabel(current.type) ?? current.type}</h3>
              {typeof current.config.code === "string" && (
                <>
                  <h3>执行代码</h3>
                  <Value value={current.config.code} />
                </>
              )}
              <h3>输入来源</h3>
              {Object.keys(current.inputs??{}).length ? <dl>{Object.entries(current.inputs).map(([name,binding])=>
                <div key={name}><dt>{name}</dt><dd>{binding.source==="literal" ? <Value value={binding.value}/> : <>
                  {{input:"任务输入",state:"工作流状态",environment:"环境参数"}[binding.source]} · {binding.pointer}
                  {binding.onMissing?.mode==="default" && <> · 默认值 <Value value={binding.onMissing.value}/></>}
                </>}</dd></div>)}</dl> : <p>未配置输入绑定</p>}
              <h3>写入状态</h3>
              {Object.keys(current.writes??{}).length ? <dl>{Object.entries(current.writes).map(([field,target])=><div key={field}><dt>{field}</dt><dd>{target}</dd></div>)}</dl> : <p>未配置状态写入</p>}
              <details><summary>完整节点配置</summary><Value value={current}/></details>
            </section> : <>
            {visits.length > 1 && (
              <label>
                执行记录
                <select
                  value={visit}
                  onChange={(e) => pick(Number(e.target.value))}
                >
                  {visits.map((v, i) => (
                    <option key={v.stepId} value={i}>
                      第 {i + 1} 次访问
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!path.length&&current.type==="core.start"&&<section><h3>本次测试输入</h3><Value value={displayInput(run.input)}/></section>}
            {!example&&!path.length&&current.type==="core.end"&&<section><h3>工作流最终输出</h3><Value value={run.output}/></section>}
            {step && step.input === undefined && step.output === undefined ? <p>仅保留节点执行状态，未提交中间输入与输出。</p> : step ? (
              <div className="cw-grid">
                <section>
                  <h3>节点输入</h3>
                  <Value value={step.input} />
                </section>
                <section>
                  <h3>节点输出</h3>
                  <Value value={step.output} />
                </section>
              </div>
            ) : (
              <p>{example?"当前为题面预览，执行后会显示此节点的实际输入与输出。":"本次运行没有经过此节点。"}</p>
            )}
            </>}
          </div>
        )}
      </div>
  </>;
}
