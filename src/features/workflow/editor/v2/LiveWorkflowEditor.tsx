import { sameWorkflowLaunch } from "@/shared/learning/workflowLaunch";
import { RunDetailsPanel } from "./RunDetailsPanel";
import {RowCheckFields} from "../../browser/RowCheckFields";
import {WorkflowSetup,useWorkflowSetup,neededConnections} from "../../browser/WorkflowSetup";
import {JsonSlotEditor} from "../../browser/JsonSlotEditor";
import {ProcessorChange} from "./ProcessorChange";
import { outgoingNotice, edgeHints, OutputDestinations, sectionNames } from "./nodePresentation";
import { WorkflowTransfer, resumeImport, type TransferRequest } from "./WorkflowTransfer";
import { packageVariables, packageNeeds, pendingNode as hasPendingResource } from "../../domain/v2/workflowPackage";
import { fileFields } from "../../domain/v2/files";
import {FilePanel,FileMapping} from "./FileInput";
import { useResultViewport } from "./useResultViewport";
import { FeedbackSteps, RunFeedback, runTime, savedResultView } from "./RunFeedback";
import { WorkflowWorkspace, ToolMenu, RunDock, type ResultPage, type WorkspaceContext } from "./WorkflowWorkspace";
import {snapshotNodes} from "./snapshotNodes";
import { browserWorkflow } from "@/shared/browser/release";
import { bindBrowserWorkflowModel, BrowserWorkflowApi } from "../../browser/BrowserWorkflowApi";
import { BrowserWorkflowSync } from "../../browser/BrowserWorkflowSync";
import { validateSchemaValue } from "../../domain/v2/validation";
import { executionObservation, executionTone, runStatusLabels } from "./executionObservation";
import { NodeResponseForm, type ResponseDraft } from './NodeResponseForm';
import { responsePresentation } from "./ResponsePresentation";
import { initializeResponseDraft, readResponseDraft, removeResponseDraft, responseDraftStorageKey, writeResponseDraft } from './responseDraft';
import { ReviewContext, reviewContextFacts } from './ReviewContext';
import { StartInputFields } from './StartInputFields';
import { ThreadRecoveryPanel } from './ThreadRecoveryPanel';
import { sendTargetEdgeId, sendTargetRelations } from "../../domain/v2/sendProjection";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ApiRequestError, subscribeApiAuthenticationFailure, type ApiAuthenticationFailure } from "@/shared/api/apiClient";
import { acknowledgeWorkflowSessionRecovery, peekWorkflowSessionRecovery, rejectRecoveredWorkflowSubmission, retainWorkflowSessionRecovery } from "./workflowSessionRecovery";
import { useBeforeUnload } from "react-router-dom";
import { Background, getNodesBounds, getViewportForBounds, MiniMap, MarkerType, ReactFlow, ReactFlowProvider, type Connection, type Edge, type EdgeChange, type NodeChange, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeft, Copy, Play, Plus, Pencil, Sparkles, Square, Trash2, Undo2, Redo2, X, ChevronLeft, Braces, AlertTriangle, History, Settings2, Layers3, Upload, Download, ZoomIn, ZoomOut, Maximize, Map as MapIcon, MessageSquareText, MoreHorizontal, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { runSubmittedNotice, useWorkflowV2Controller, workflowApiV2 } from "../../application/v2/useWorkflowV2Controller";
import { cloudWorkflowDisabledMessage, workflowErrorMessage } from "../../repository/v2/WorkflowApiV2";
import { environmentAvailability } from "../../application/v2/environmentAvailability";
import { AuthoringProcessing, NodeRuntimeFields } from "./AuthoringFields";
import { ConfirmationFields } from "./ConfirmationFields";
import { insertAuthoringNode } from "../../domain/v2/messageAuthoring";
import { RouterFields, RouterReads } from "./RouterFields";
import { GraphRuntimeFields } from "./GraphRuntimeFields";
import { GraphInterfaceFields, GraphOutputFields } from "./GraphInterfaceFields";
import { ResultPresentationFields } from "./ResultPresentationFields";
import { scopedWorkflow } from "../../application/v2/scopedWorkflow";
import { createScopeMemoryStore, navigationScopeUi, scopeMemoryKey, scopeUiHasVisiblePanel, type WorkflowScopeContext, type WorkflowScopeTab, type WorkflowScopeUi } from "./subgraphNavigation";import { authoringNodeTypes, createAuthoringNode, frontendCapabilities, graphAtPath, graphInNode, editorAtPath, nodeAtGraphPath, nodeOutlets, nodeAuthoring, outletDisplayName, replaceGraph } from "../../domain/v2/authoring";
import { workflowReferenceInNode, workflowReferenceUsages, type WorkflowReference } from "../../domain/v2/workflowReferences";
import { referenceInputFields, referenceMappingIssues, referenceOutputFields, workflowReferenceConfig } from "../../domain/v2/workflowReferenceMapping";
import { WorkflowReferencePicker, type ReferencePickerSelection } from "./WorkflowReferencePicker";
import { WorkflowReferenceUpgradeDialog, type ReferenceUpgradeSelection } from "./WorkflowReferenceUpgradeDialog";
import { WorkflowArchiveDialog } from "./WorkflowArchiveDialog";
import { WorkflowReferenceTarget } from "./WorkflowReferenceTarget";
import { WorkflowReferenceSummary } from "./WorkflowReferenceSummary";
import { referenceDocumentKey, ReferenceDocumentStore, type ReferenceDocumentState, type FrozenReferences } from "./referenceDocuments";
import { firstBlockingReferenceUsage, referenceDocumentPlan, validateWorkflowReferenceUsages } from "./referenceValidation";
import "./workflowReference.css";
import { referenceChildAncestors, referenceBreadcrumb, referenceOverlayKey, type ReferenceEditorContext, type ReferenceOpenRequest } from "./referenceNavigation";
import { cancelReferenceHistoryLeave, closeReferenceHistory, openReferenceHistory, registerReferenceHistoryLeave, releaseReferenceHistory } from "./referenceHistory";
import { resolveWorkflowFocus } from "./workflowFocus";
import { WorkflowLeaveBlocker, type WorkflowBlockerControl } from "./WorkflowLeaveBlocker";
import { createNodeV2 } from "../../domain/v2/factory";
import { nodeCardSummary } from "../../domain/v2/nodeSummary";
import type { Binding, EditorDocumentV2, JsonSchema, JsonValue, LlmConfigV2, VariableEnvironment, WorkflowConfiguration, WorkflowDefinitionV2, WorkflowDiagnostic, WorkflowDocumentV2, WorkflowEditorFocus, WorkflowLaunchContext, WorkflowNodeV2, WorkflowReferenceTargetInfo, WorkflowRevisionSummary, WorkflowPortPlacement, WorkflowRouting, WorkflowRunV2, WorkflowTemplateSummary, WorkflowTool, WorkflowTransitionV2 } from "../../domain/v2/types";
import { bindingSchema, executionPolicySchema, formatSchemaError, stateSchemaV2 } from "../../domain/v2/schema";
import { z } from "zod";
import { WorkflowDialog } from "./WorkflowDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { JsonField, JsonDraftProvider, type JsonDraftStore } from "./JsonField";
import { putValue } from "./SchemaForm";
import { RunPreparationDialog } from "./RunPreparationDialog";
import { RunInputSnapshot } from "./RunInputSnapshot";
import { InputReuseOmissions } from "./InputReuseOmissions";
import { reusableRunInput, runRevisionNotice, type RunInputReuseOmission } from "./runInputReuse";
import { SubgraphInvocationHistory } from "./SubgraphInvocationHistory";
import { definitionHasFixedReferences, expandRunDefinition } from "../../domain/v2/runReferences";
import { useRunReferences } from "./useRunReferences";
import { runWaitingResponseTarget } from "./runWaitingResponse";
import { interruptRequiresChildState, interruptScopeThread, type InterruptScope } from "./interruptScope";
import { useInterruptScopes } from "./useInterruptScopes";
import { stepInvocationIdentity, subgraphInvocationDetails, subgraphInvocations } from "./subgraphInvocations";
import { WorkflowOverview } from "./WorkflowOverview";
import { ModelStreamFeed } from "./ModelStreamFeed";
import { EnvironmentPanel } from "./EnvironmentPanel";
import { applyConnectionUpdates, applyCapabilityBindings, referencedResourceUpdates, unresolvedCapabilities } from "../../domain/v2/connectionReferences";
import { GRAPH_OUTPUT_NODE_ID, pointerFieldName, stateFieldConsumers, stateFieldProducers } from "../../domain/v2/dataFlow";
import { readOutputPointer, stepSucceeded } from "../../domain/v2/runData";
import { reconcileToolInputs, toolParamRows } from "../../domain/v2/toolParams";
import { NodeRunDataTab } from "./NodeRunDataTab";
import { browserFunctionTemplate, FunctionContractFields, useExtensions } from "./FunctionExecutionFields";
import { isRetiredNode } from "../../domain/v2/nodeVersions";
import { withRenamedNodeParams } from "../../domain/v2/promptAuthoring";
import { NodeDebugDialog } from "./NodeDebugDialog";
import { VariableEnvironmentSelect } from "./VariableEnvironmentSelect";
import { inputChromeWidth, measureInputTextWidth, workflowNameInputWidth } from "./workflowNameWidth";
import { historyRunBannerText } from "./historySelection";
import { RunWaitNotice } from "./RunWaitNotice";
import { handleWorkflowShortcut } from "./workflowShortcuts";
import { userModelProviders } from "../../resources/providerModel";
import { pruneOrphanStateFields, renameStateField, withStateField, stateFieldInitial, withDefaultNodeOutput, withStateFieldInitial, withStateFieldInput, withStateFieldSchema, withStateFieldWrite, withStateReducer, type StateFieldType } from "../../domain/v2/stateAuthoring";
import { flattenOutputItems, nodeOutputItems, outputTypeMismatch, primaryToolOutput, structuredOutputFields } from "../../domain/v2/outputStructure";
import { bindingOptionReason } from "./BindingSelect";
import { laterProducerFields } from "../../domain/v2/nodeOrder";
import { removeModelStructuredField, renameModelStructuredField, renameModelStructuredWriteField, withModelStructuredField } from "../../domain/v2/structuredOutput";
import { ResourceCenterDialog } from "../../resources/ResourceCenterDialog";
import { ResourcePanel } from "../../resources/ResourcePanel";
import { ResourceEditor, type ResourceEditorTarget } from "../../resources/ResourceEditor";
import type { ResourceSection } from "../../resources/resourceTypes";
import { connectDispatch } from "../../domain/v2/dispatchBinding";
import { LlmAdvancedSettings, LlmHistoryInput, ProcessingFields } from "./ProcessingFields";
import { ExecutionDetails } from "./ExecutionDetails";
import { ExecutionBubbles, WaitingResponseBubble } from "./ExecutionBubbles";
import { executionPolicySummary, latestNodeSteps, presentRunSteps, processingDescription } from "./executionPresentation";
import { relativeRunTime } from "../../domain/v2/runSummary";
import { NodePanel, type NodePanelSection } from "./NodePanel";
import type { AssistantProposalPreview } from "./assistantProposalPreview";
import { AssistantProposalCard } from "./AssistantProposalCard";
import { EduFlowAssistant } from "@/features/assistant/components/EduFlowAssistant";
import { useAssistantRuntime } from "@/features/assistant/AssistantRuntimeContext";
import type { AssistantContext } from "@/features/assistant/assistantContext";
import { ComponentLibrary } from "./ComponentLibrary";
import { WorkflowRunHistory } from "./WorkflowRunHistory";
import { EmptyCanvasStart } from "./EmptyCanvasStart";
import { applyStartingTemplate } from "../../domain/v2/startingTemplates";
import { nodeIssueReason, preflightIssuesForReadyCatalog, runPreflight, toolOutputRemoved, type RunPreflightIssue } from "./runPreflight";
import { presentExecutionError, type ErrorActionHint } from "./errorPresentation";
import { ExecutionErrorCard } from "./ExecutionErrorCard";
import { addDeclaredParam, NodeParamsTable } from "./NodeParamsTable";
import { applyWorkbenchBinding, workbenchUseHint } from "./workbenchBinding";
import { NodeOutputsTable } from "./NodeOutputsTable";
import { StatePanel } from "./StatePanel";
import { nodeLabelIndex } from "./StateFields";
import { EdgeAnchorContext, EdgeAnchorPreviewProvider, EdgeEditingContext, EdgeInsertionContext, WorkflowEdge, WorkflowNode, type CanvasNode } from "./WorkflowGraph";
import { edgesWithMeasuredPorts } from "./portReadiness";
import { overviewFitOptions, overviewRegion, viewportShowsBounds, type CanvasViewport } from "./viewport";
import { diagnosticTarget, diagnosticText, runFailureTarget } from "./diagnostics";
import { readableAnswer, StructuredValue, presentRunResult, FinalRunResult, RunEffectNotice, RunToolActivity } from "./RunOutput";
import {AdvicePanel} from "./AdvicePanel";
import { definitionHasExternalWriteTools, externalEffectNotice } from "./toolActivity";
import { syncJoinPredecessors, additionPosition, insertionOutlet, insertOnEdge, removeCanvasElements } from "./graphEditing";
import "./workflowV2.css";
import { SnapshotPlayback, type WorkflowSnapshotRun } from "./SnapshotPlayback";

const runInputDraftId = "runtime-input";
const bindingMapSchema = z.record(z.string(), bindingSchema);
const validateForm = (schema: z.ZodType) => (value: unknown) => { const result = schema.safeParse(value); return result.success ? undefined : formatSchemaError(result.error); };
const canvasAria = { "controls.zoomIn.ariaLabel": "放大画布", "controls.zoomOut.ariaLabel": "缩小画布", "controls.fitView.ariaLabel": "适应画布", "controls.interactive.ariaLabel": "切换交互锁定", "minimap.ariaLabel": "流程小地图" };
const canvasTypes = { workflowV2: WorkflowNode }; const edgeTypes = { editable: WorkflowEdge };
// React Flow queues fitView; keep this prop stable so a mode render cannot overwrite the requested fit.
const readableFitOptions = { minZoom: .9, maxZoom: 1 };
const statusLabel = runStatusLabels;
function loadReferenceDocument(workflowId: string, revision: number) {
  return () => Promise.all([workflowApiV2.get(workflowId, revision), workflowApiV2.get(workflowId)])
    .then(([document, latest]) => ({ ok: true as const, document, latestRevision: latest.definition.revision }))
    .catch(reason => {
      const missing = reason instanceof ApiRequestError && reason.status === 404;
      return { ok: false as const, message: missing ? "目标工作流或固定版本不存在、已删除，或当前账号无权访问。" : workflowErrorMessage(reason), missing };
    });
}
function toolRefs(node: WorkflowNodeV2): string[] { const value = node.config.allowedToolRefs; return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }
let liveWorkflowEditorCount = 0;
const outlets = nodeOutlets;
function visibleOutletLabel(node: WorkflowNodeV2 | undefined, outlet: string) {
  // Send schedules `item` tasks and its `next` continuation together, so both
  // outlets need a visible name; ordinary `next` edges stay unlabelled.
  return node?.type === "control.send" && outlet === "next" ? "下一步" : outletDisplayName(node, outlet);
}
function transitionLabel(node: WorkflowNodeV2 | undefined, outlet: string) { return visibleOutletLabel(node, outlet); }
function insertionEdgeLocation(definition: WorkflowDefinitionV2, edgeId: string | null) {
  const edge = edgeId ? definition.transitions.find(item => item.id === edgeId) : undefined;
  if (!edge) return null;
  const from = definition.nodes.find(node => node.id === edge.from);
  const to = definition.nodes.find(node => node.id === edge.to);
  const outlet = transitionLabel(from, edge.outlet);
  return { id: edge.id, label: `${from?.label ?? edge.from}${outlet ? ` · ${outlet}` : ""} → ${to?.label ?? edge.to}` };
}
function SnapshotCanvas({ snapshot: rootSnapshot, focusedNode, focusedPath=[] }: { snapshot: WorkflowDocumentV2; focusedNode?: string | null; focusedPath?:string[] }) {
  const [path,setPath]=useState<string[]>(focusedPath);
  const definition=graphAtPath(rootSnapshot.definition,path);
  const snapshot=useMemo(()=>({definition,editor:editorAtPath(rootSnapshot.editor,path,definition)}),[rootSnapshot,definition,path]);
  const historyViews=useRef(new Map<string,{x:number;y:number;zoom:number}>());
  const pathKey=JSON.stringify(path);
  const initialFocus = focusedNode && pathKey === JSON.stringify(focusedPath) && definition.nodes.some(node => node.id === focusedNode) ? focusedNode : undefined;
  function navigateHistory(next:string[]){setPath(next);setSelectedNodeId("");setSizes({});}
  const graph = useRef<ReactFlowInstance<CanvasNode> | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState(focusedNode ?? "");
  const [viewMode, setViewMode] = useState<"readable" | "overview" | "custom">("readable");
  const [zoom, setZoom] = useState(.9);
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const nodes = useMemo<CanvasNode[]>(() => snapshotNodes(snapshot).map(node => ({ ...node, selected: node.id === selectedNodeId, measured: sizes[node.id] })), [snapshot, selectedNodeId, sizes]);
  const edges = useMemo<Edge[]>(() => [...snapshot.definition.transitions,...sendTargetRelations(snapshot.definition)].map(edge => ({ id: edge.id,style:edge.id===sendTargetEdgeId(edge.from)?{strokeDasharray:"6 5"}:undefined, source: edge.from, target: edge.to, sourceHandle: edge.outlet, targetHandle: `target-${edge.id}`, label: transitionLabel(snapshot.definition.nodes.find(node => node.id === edge.from), edge.outlet), type: "editable", data: { routing: snapshot.editor.edges[edge.id]?.routing, sourceBounds: nodeBounds(snapshot.definition, snapshot.editor, edge.from, sizes), targetBounds: nodeBounds(snapshot.definition, snapshot.editor, edge.to, sizes) }, markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 } })), [snapshot, sizes]);
  function centerNode(instance: ReactFlowInstance<CanvasNode>, id: string) {
    const { x, y, width, height } = nodeBounds(snapshot.definition, snapshot.editor, id, sizes);
    void instance.setCenter(x + width / 2, y + height / 2, { zoom: readableFitOptions.minZoom });
  }
  function initializeGraph(instance: ReactFlowInstance<CanvasNode>) {
    graph.current = instance;
    const saved = historyViews.current.get(pathKey);
    if (saved) void instance.setViewport(saved);
    else if (initialFocus) centerNode(instance, initialFocus);
  }
  function locateNode(id: string) {
    setSelectedNodeId(id); setViewMode("readable");
    if (id && graph.current) centerNode(graph.current, id);
  }
  function measure(changes: NodeChange<CanvasNode>[]) {
    for (const change of changes) if (change.type === "dimensions" && change.dimensions) {
      const dimensions = change.dimensions;
      setSizes(current => current[change.id]?.width === dimensions.width && current[change.id]?.height === dimensions.height ? current : { ...current, [change.id]: dimensions });
    }
  }
  return <>
    <div className="wf-v2-snapshot-canvas" aria-label="历史定义画布"><ReactFlow key={pathKey} ariaLabelConfig={canvasAria} nodes={nodes} edges={edges} onInit={initializeGraph} onNodesChange={measure} onNodeClick={(_, node) => setSelectedNodeId(node.id)} onMoveEnd={(event, viewport) => { historyViews.current.set(pathKey,viewport);setZoom(viewport.zoom); if (event) setViewMode("custom"); }} edgeTypes={edgeTypes} nodeTypes={canvasTypes} nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} minZoom={.02} fitView={!initialFocus && !historyViews.current.has(pathKey)} fitViewOptions={readableFitOptions}><Background gap={24}/><MiniMap style={{width:120,height:80}} pannable zoomable/></ReactFlow></div>
    <nav className="wf-snapshot-tools" aria-label="历史画布导航">
      <div className="wf-graph-crumb"><button onClick={()=>navigateHistory([])}>历史主流程</button>{path.map((id,index)=><button key={index} onClick={()=>navigateHistory(path.slice(0,index+1))}>› {graphAtPath(rootSnapshot.definition,path.slice(0,index)).nodes.find(node=>node.id===id)?.label??id}</button>)}</div>
      {snapshot.definition.nodes.some(node=>node.id===selectedNodeId&&graphInNode(node))?<button onClick={()=>navigateHistory([...path,selectedNodeId])}>进入只读子图</button>:null}
    <p className="wf-snapshot-view-hint" role="status">{viewMode === "overview" ? "全图概览：标签可能缩小，请返回可读视图查看细节。" : "可拖动画布或点击小地图查看屏外节点，也可选择下方节点定位。"} 当前缩放 {Math.round(zoom * 100)}%。</p>
      <button type="button" onClick={() => { setViewMode("custom"); void graph.current?.zoomIn(); }}>放大历史画布</button>
      <button type="button" onClick={() => { setViewMode("custom"); void graph.current?.zoomOut(); }}>缩小历史画布</button>
      <button type="button" onClick={() => { setViewMode("readable"); void graph.current?.fitView({ minZoom: .9, maxZoom: 1 }); }}>返回历史可读视图</button>
      <button type="button" aria-pressed={viewMode === "overview"} onClick={() => { setViewMode("overview"); void graph.current?.fitView({ minZoom: .1, maxZoom: 1 }); }}>历史全图概览</button>
      <label>定位历史节点<select aria-label="定位历史节点" value={selectedNodeId} onChange={event => locateNode(event.target.value)}><option value="">请选择节点</option>{snapshot.definition.nodes.map(node => <option key={node.id} value={node.id}>{node.label}</option>)}</select></label>
    </nav>
    <details><summary>当前历史图定义（只读） · {snapshot.definition.name}</summary><pre>{JSON.stringify(snapshot.definition,null,2)}</pre></details>
  </>;
}
function nodeBounds(definition: WorkflowDefinitionV2, editor: EditorDocumentV2, id: string, sizes: Record<string, { width: number; height: number }>) {
  const index = definition.nodes.findIndex(node => node.id === id);
  const type = definition.nodes[index]?.type;
  const round = type === "core.start" || type === "core.end";
  return { ...(editor.nodes[id] ?? { x: 80 + index * 240, y: 160 }), width: sizes[id]?.width ?? (round ? 64 : 170), height: sizes[id]?.height ?? (round ? 64 : 150), round };
}
/** Contextual controls for inspecting a supplied run in the ordinary workflow workspace. */
type SnapshotControls = {
  source: "submission" | "teaching";
  backLabel: string;
  actions: ReactNode;
  panel: ReactNode;
  playback: boolean;
  showTrace: boolean;
  panelOpen: boolean;
  onHistory(): void;
  onInspect(): void;
};
export type PracticeControls={
  request?:string
  onFinish:(id:string,status:string)=>void
  onError:(message:string)=>void
  onDirty:(value:boolean)=>void
  onSaved:()=>void
}
export function LiveWorkflowEditor({ verifyInputs, practice, initial, syncWarning, ownerId, navigation, launchContext, trialInput, assistantProposal, onBack, onOpen, onAssignmentRun, assignmentRunLabel, assignmentResources, reference, initialEnvironmentRef, initialFocus, forceReadOnly = false, frozenRefs, snapshotRun, snapshotControls, onDirtyChange, historyKey }: { verifyInputs?:()=>Promise<void>; practice?:PracticeControls; initial: WorkflowDocumentV2; syncWarning?: boolean; ownerId: string; navigation: ReactNode; launchContext?: WorkflowLaunchContext; trialInput?:JsonValue; assistantProposal?: AssistantProposalPreview; onBack: () => void; onOpen: (id: string) => void; onAssignmentRun?: (runId: string) => void; assignmentRunLabel?:string; assignmentResources?:(runId:string)=>ReactNode; reference?: ReferenceEditorContext; initialEnvironmentRef?: string; initialFocus?: WorkflowEditorFocus; forceReadOnly?: boolean; frozenRefs?: FrozenReferences; snapshotRun?: WorkflowSnapshotRun; snapshotControls?: SnapshotControls; onDirtyChange?: (dirty: boolean) => void; historyKey?: string }) {
  const [operations, setOperations] = useState<import("../../domain/v2/types").TransformOperations>();
  useEffect(() => {
    let active = true;
    void workflowApiV2.capabilities().then(catalog => {
      if (active) setOperations(catalog.operations ?? {});
    }).catch(() => {
      if (active) setOperations({});
    });
    return () => { active = false; };
  }, []);
  const executionBlocked = browserWorkflow ? undefined : cloudWorkflowDisabledMessage;
  const detached = Boolean(frozenRefs || snapshotRun || (forceReadOnly && snapshotControls));
  const workspace = useContext(WorkflowWorkspace);
  const tools: WorkspaceContext = reference || detached ? {} : workspace;
  const [sessionRecovery] = useState(() => detached ? undefined : peekWorkflowSessionRecovery(ownerId, initial.definition.workflowId));
  const rejectRecoverySubmission = useCallback((key: string) => rejectRecoveredWorkflowSubmission(ownerId, initial.definition.workflowId, key), [ownerId, initial.definition.workflowId]);
  const rootController = useWorkflowV2Controller(initial, launchContext, sessionRecovery?.controller, rejectRecoverySubmission, initialEnvironmentRef, detached, verifyInputs);
  const suppliedInput = trialInput === undefined ? launchContext?.workflowInput : trialInput;
  const callerInputKey = suppliedInput === undefined ? "" : JSON.stringify(suppliedInput);
  const callerInputReadOnly = callerInputKey !== "";
  const caseKey = practice ? launchContext?.caseId ?? "" : undefined;
  const previousCase = useRef(caseKey);
  const previousInput = useRef(callerInputKey);
  const debugInput = useRef<JsonValue>({});
  useLayoutEffect(() => {
    const replaced = !!caseKey && previousInput.current !== callerInputKey;
    previousInput.current = callerInputKey;
    if (previousCase.current !== caseKey || replaced) {
      if (previousCase.current === "") debugInput.current = rootController.input;
      previousCase.current = caseKey;
      if (tab === "run" && !tools.assessment) setInspectorOpen(false);
      rootController.exitObservation();
      rootController.setError("");
      if (!caseKey) rootController.replaceInput(debugInput.current, true);
    }
    if (callerInputKey) rootController.replaceInput(JSON.parse(callerInputKey) as JsonValue, Boolean(launchContext?.deliveryId));
  }, [callerInputKey, caseKey]);
  const initialRunLink = useRef(detached || reference || trialInput !== undefined ? null : new URLSearchParams(window.location.search).get("run"));
  const [viewingRun,setViewingRun] = useState(Boolean(initialRunLink.current));
  // A live run never replaces the editing draft. Only an explicit history selection is read-only.
  const executionView=Boolean(snapshotRun) || viewingRun;
  // A just-completed live Run has no history selection yet but still owns the
  // exact frozen targets its result details must show. Load them for any open
  // Run; the hook generation-guards switches and caches by Run id.
  const {runReferences,runReferencesLoading,runReferencesError}=useRunReferences(rootController.run);
  const inspection = useMemo(()=>{
    if (snapshotRun) {
      const targets = snapshotRun.references.map(definition => ({
        workflowId: definition.workflowId, revision: definition.revision, name: definition.name, definition, environmentRef: "browser",
      }));
      return {...initial, definition: expandRunDefinition(initial.definition, {available:true, targets, environments:[]})};
    }
    if (initialRunLink.current) return null;
    if(!executionView||!rootController.runSnapshot)return null;
    return {...rootController.runSnapshot,definition:expandRunDefinition(rootController.runSnapshot.definition,runReferences)};
  },[executionView,rootController.runSnapshot,runReferences,snapshotRun,initial]);
  const workflowName = inspection?.definition.name ?? rootController.definition.name;
  const nameMeasureRef = useRef<HTMLSpanElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [workflowNameWidth, setWorkflowNameWidth] = useState(160);
  useLayoutEffect(() => {
    const measure = nameMeasureRef.current;
    const input = nameInputRef.current;
    if (!measure || !input) return;
    const update = () => setWorkflowNameWidth(workflowNameInputWidth(measureInputTextWidth(input, measure), inputChromeWidth(input)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(measure);
    let cancelled = false;
    void document.fonts?.ready.then(() => { if (!cancelled) update(); });
    return () => { cancelled = true; observer.disconnect(); };
  }, [workflowName]);
  const projectionRoot = inspection ? { ...rootController, ...inspection, steps: snapshotRun?.steps ?? rootController.steps, input: snapshotRun ? snapshotRun.input : rootController.input } : rootController;
  const resolvedInitialFocus = useMemo(() => resolveWorkflowFocus(initial.definition, initialFocus), [initial.definition, initialFocus]);
  const [graphPath, setGraphPath] = useState<string[]>(() => resolvedInitialFocus?.graphPath ?? []);
  const [selectedSubgraphInvocation, setSelectedSubgraphInvocation] = useState("");
  const [queuedDiagnostic,setQueuedDiagnostic]=useState<WorkflowDiagnostic|null>(null);
  const scopeViews = useRef(new Map<string, { x: number; y: number; zoom: number }>());
  let safePath = graphPath;
  try { graphAtPath(projectionRoot.definition, safePath); } catch { safePath = []; }
  const controller = scopedWorkflow(projectionRoot, safePath); const { definition, editor, run } = controller;
  const assignmentRunReady = run?.status === "success" && run.mode === "live" && launchContext && onAssignmentRun
    && sameWorkflowLaunch(run.launchContext, launchContext);
  const assignmentRunAction = assignmentRunReady ? <button type="button" className="wf-assignment-run-return" onClick={() => onAssignmentRun(run.runId)}>{assignmentRunLabel??"返回作业提交"}</button> : null;
  // Run details (including a live Run before any history selection) read the
  // exact saved revision, never the current editing draft or a target head.
  const runScopeDefinition = useMemo(
    () => rootController.runSnapshot ? expandRunDefinition(rootController.runSnapshot.definition, runReferences) : null,
    [rootController.runSnapshot, runReferences],
  );
  const runTabDefinition = inspection?.definition ?? runScopeDefinition ?? rootController.definition;
  const expectsFrozenReferences = Boolean(run && ((run.referenceCount ?? 0) > 0 || definitionHasFixedReferences(runTabDefinition)));
  const referencesUnavailable = Boolean(run && expectsFrozenReferences && !runReferencesLoading && ((runReferences && !runReferences.available) || Boolean(runReferencesError)));
  const frozenReferenceCount = runReferences?.available ? runReferences.targets.length : (run?.referenceCount ?? 0);
  // The node that owns the subgraph currently on screen, for the "back to caller" control.
  const callerNode = safePath.length ? graphAtPath(projectionRoot.definition, safePath.slice(0, -1)).nodes.find(node => node.id === safePath[safePath.length - 1]) : undefined;
  const historyInvocationDetails = useMemo(() => executionView && run ? subgraphInvocationDetails(rootController.steps, runTabDefinition, runReferences) : [], [executionView, run?.runId, rootController.steps, runTabDefinition, runReferences]);
  const currentScopeReference = useMemo(() => {
    if (!executionView || !safePath.length) return undefined;
    // A frozen canvas identifies its target even if no distinct call task
    // was recorded. Showing that revision does not imply an invocation.
    if (inspection && callerNode?.config.workflowRef && runReferences?.available) {
      const target = runReferences.targets.find(item => item.workflowId === definition.workflowId
        && item.revision === definition.revision && item.environmentRef === callerNode.config.environmentRef);
      if (target) return { revision: target.revision, environmentRef: target.environmentRef, targetAvailable: true };
    }
    const match = historyInvocationDetails
      .filter(detail => detail.graphPath.length <= safePath.length && detail.graphPath.every((id, index) => safePath[index] === id))
      .sort((left, right) => right.graphPath.length - left.graphPath.length)[0];
    return match?.declaredTarget ? { ...match.declaredTarget, targetAvailable: match.targetAvailable } : undefined;
  }, [executionView, historyInvocationDetails, safePath, inspection, callerNode, runReferences, definition]);
  const assistantRuntime = useAssistantRuntime();
  const visibleDiagnostics = controller.diagnostics;
  const selectedInvocationGroup = selectedSubgraphInvocation ? subgraphInvocations(rootController.steps).find(group => group.key === selectedSubgraphInvocation) : undefined;
  const invocationScoped = Boolean(selectedInvocationGroup && JSON.stringify(selectedInvocationGroup.graphPath) === JSON.stringify(safePath));
  const graphScope = (path: readonly string[] | undefined) => JSON.stringify(Array.isArray(path) ? path : []);
  const baseVisibleSteps = presentRunSteps(controller.run,controller.steps).filter(step=>graphScope(step.graphPath??[])===graphScope(safePath));
  const visibleSteps = invocationScoped ? baseVisibleSteps.filter(step => stepInvocationIdentity(step)?.key === selectedInvocationGroup?.key) : baseVisibleSteps;
  const visibleEvents = controller.events;
  const [selection, setSelection] = useState<string | null>(() => resolvedInitialFocus?.nodeId ?? null); const [edgeSelection, setEdgeSelection] = useState<string | null>(null);
  const [pendingNodeFocus, setPendingNodeFocus] = useState<(WorkflowEditorFocus & { panel?: "execution" }) | null>(null);
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 900px)").matches);
  const [tab, setTab] = useState<WorkflowScopeTab>("node"); const [paletteOpen, setPaletteOpen] = useState(false); const [inspectorOpen, setInspectorOpen] = useState(false); const [minimapOpen, setMinimapOpen] = useState(false);
  const [historyOpen,setHistoryOpen] = useState(false), [bubblesOpen,setBubblesOpen] = useState(!snapshotRun);
  const [insertionEdgeId, setInsertionEdgeId] = useState<string | null>(null);
  const standalonePaletteOpen = paletteOpen && insertionEdgeId === null;
  const [assistantPreviewOpen,setAssistantPreviewOpen] = useState(false);
  const [assistantPreviewPosition,setAssistantPreviewPosition] = useState<{ left: number; top: number; width: number; maxHeight: number }>({ left: 16, top: 80, width: 340, maxHeight: 320 });
  const historyReturn = useRef<{ path: string[]; nodeId: string | null; edgeId: string | null; run: WorkflowRunV2 | null } | null>(null);
  const lastHistoryRow = useRef<string | null>(null);
  const historyTrigger = useRef<HTMLButtonElement>(null);
  const [debugOpen,setDebugOpen] = useState(false); const [debugFocus,setDebugFocus] = useState<"config"|"test">("config");
  const [variableConfiguration,setVariableConfiguration] = useState<WorkflowConfiguration | null>(null);
  const [variableEnvironmentId,setVariableEnvironmentId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (detached) return;
    const storageKey = `eduflow.workflow.variableEnvironment.${rootController.definition.workflowId}`;
    void workflowApiV2.configuration().then(value => {
      if (!active) return;
      setVariableConfiguration(value);
      const environments = value.environments ?? [];
      let stored: string | null = null;
      try { stored = window.localStorage.getItem(storageKey); } catch { stored = null; }
      const fallback = value.defaultEnvironmentId ?? environments[0]?.id ?? null;
      setVariableEnvironmentId(current => current ?? (stored && environments.some(environment => environment.id === stored) ? stored : fallback));
    }).catch(() => { /* the service notice already covers unavailable workflow services */ });
    return () => { active = false; };
  }, [rootController.definition.workflowId, detached]);
  useEffect(() => { controller.setVariableEnvironment(variableEnvironmentId); }, [variableEnvironmentId]);
  const variableEnvironments = useMemo<VariableEnvironment[]>(() => variableConfiguration?.environments ?? [], [variableConfiguration]);
  const [resourceCenter,setResourceCenter] = useState<{ open: boolean; focusTool?: string; initialSection?: ResourceSection; intent?: { kind: "create"; section: ResourceSection; onCreated: (ref: string, version: number, content?: Record<string, JsonValue>) => void } } | null>(null);
  const [resourceNotice, setResourceNotice] = useState("");
  const [toolChoice, setToolChoice] = useState<{ tools: WorkflowTool[]; apply: (tool: WorkflowTool) => void } | null>(null);
  const [repairReturn, setRepairReturn] = useState<{ producer: string; consumer: string } | null>(null);
  const [resourcePanelOpen,setResourcePanelOpen] = useState(false);
  const [resourceEditor,setResourceEditor] = useState<{ target: ResourceEditorTarget; onSaved?: (ref: string, version: number, content?: Record<string, JsonValue>) => void } | null>(null);
  const [panelReset,setPanelReset]=useState({nodeId:"",index:0});
  const [nodeTab,setNodeTab] = useState<"config"|"execution">("config"), [selectedStepId,setSelectedStepId] = useState<string|null>(null);
  const [transfer,setTransfer]=useState<TransferRequest|null>(null);
  const [childDocs,setChildDocs]=useState<WorkflowDocumentV2[]>([]);
  const [exportNotice,setExportNotice]=useState("");
  const [preflightIssues,setPreflightIssues]=useState<RunPreflightIssue[]>([]);
  const [runBlockedIssues,setRunBlockedIssues]=useState<RunPreflightIssue[]>([]);
  const [startCardsDismissed,setStartCardsDismissed]=useState(false);
  const [spotlightNodeId,setSpotlightNodeId]=useState<string|null>(null);
  const [starterTemplates,setStarterTemplates]=useState<WorkflowTemplateSummary[]>([]);
  const [browseStarters, setBrowseStarters] = useState(!browserWorkflow);
  const [starterLoading,setStarterLoading]=useState(!browserWorkflow), [starterError,setStarterError]=useState(""), [starterRetry,setStarterRetry]=useState(0);
  useEffect(()=>{
    if (!browseStarters) return;
    let active=true; setStarterLoading(true); setStarterError("");
    void workflowApiV2.templates("starter").then(data=>{ if(active){ setStarterTemplates(data.items); setStarterError(""); } })
      .catch(reason=>{ if(active) setStarterError(workflowErrorMessage(reason)); })
      .finally(()=>{ if(active) setStarterLoading(false); });
    return ()=>{ active=false; };
  },[starterRetry, browseStarters]);
  // A resolved conflict or any other edit removes a stale run-blocked notice.
  // Returning the current array when it is already empty lets React bail out;
  // an unconditional new array would turn any definition re-render into a
  // state update and can amplify an unstable scope into an update loop.
  useEffect(() => { setRunBlockedIssues(current => current.length ? [] : current); }, [definition]);
  const displayedDefinition = definition;
  const displayedEditor = editor;
  const exactView = executionView || forceReadOnly || !!initial.archived || graphPath.length > 0;
  const rootRevision = projectionRoot.definition.revision;
  const assistantUnavailable = exactView && (rootRevision < 1 || safePath !== graphPath ||
    (executionView && (!inspection || !run || run.runId !== rootController.observedRunId ||
      run.workflowId !== rootController.definition.workflowId || run.revision !== rootRevision)));
  const assistantRun = executionView ? run : exactView ? null : rootController.history[0] ?? run;
  const assistantSelectedNode = displayedDefinition.nodes.find(node => node.id === selection) ?? null;
  const assistantWorkflowContext = useMemo<AssistantContext>(() => ({
    workspace: "canvas",
    experienceMode: "learn",
    workflowId: rootController.definition.workflowId,
    ...(assistantSelectedNode ? { workflowNodeId: assistantSelectedNode.id } : {}),
    ...(exactView ? { workflowRevision: rootRevision, workflowGraphPath: graphPath } : {}),
    ...(assistantRun?.runId ? { runId: assistantRun.runId } : {}),
    userRole: assistantRuntime.session.role,
    capabilities: assistantRuntime.session.capabilities
  }), [assistantRun?.runId, assistantRuntime.session.capabilities, assistantRuntime.session.role,
    rootController.definition.workflowId, assistantSelectedNode?.id, exactView, graphPath, rootRevision]);
  const assistantWorkflowLabel = useMemo(() => {
    if (assistantUnavailable) return "当前工作流版本或运行记录暂不可用";
    const status = assistantRun ? runStatusLabels[assistantRun.status] ?? assistantRun.status : "还没有运行";
    const scope = exactView ? `${displayedDefinition.name} · 版本 ${displayedDefinition.revision}` : "工作流";
    const runLabel = executionView ? ` · 所选运行：${status}` : exactView ? "" : ` · 最近运行：${status}`;
    return `${scope} · ${displayedDefinition.nodes.length} 个节点 · ${assistantSelectedNode ? `已选：${assistantSelectedNode.label}` : "未选节点"}${runLabel}`;
  }, [assistantUnavailable, assistantRun, assistantSelectedNode, displayedDefinition, exactView, executionView]);
  const canvasModeKey = executionView ? `run:${rootController.observedRunId ?? "loading"}` : "draft";
  const canvasIdentity = `${definition.workflowId}:${canvasModeKey}:${definition.revision}:${JSON.stringify(safePath)}`;
  // Autosave bumps the revision without changing what the user is looking at.
  const canvasViewKey = `${definition.workflowId}:${canvasModeKey}:${JSON.stringify(safePath)}`;
  const readOnly = executionView || safePath.length > 0 || Boolean(initial.archived) || forceReadOnly || !!frozenRefs;
  const referenceCrumbs = reference ? referenceBreadcrumb({ ancestors: reference.ancestors, currentName: workflowName, currentRevision: definition.revision, pinnedRevision: reference.pinnedRevision }) : [];
  const executionByNode = useMemo(() => latestNodeSteps(visibleSteps), [visibleSteps]);
  const [inputReuseOmissions, setInputReuseOmissions] = useState<RunInputReuseOmission[]>([]);
  const [reusedRunRevision, setReusedRunRevision] = useState<number | null>(null);
  const [dialog, setDialog] = useState<"leave" | "run" | "rerun" | "template" | "archive" | "versions" | "conflict" | "preflight" | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; message: string; confirmLabel: string; danger?: boolean; onConfirm: () => void } | null>(null);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [resultCardExpanded, setResultCardExpanded] = useState(true);
  const savedRunId = tools.assessment?.runId;
  const resultId = run?.runId ?? savedRunId;
  const [resultPage, setResultPage] = useState<ResultPage>("output");
  const resultScroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setResultPage("output");
    setResultCardExpanded(true);
  }, [caseKey, resultId]);
  useLayoutEffect(() => {
    if (tab === "run") resultScroll.current?.scrollTo({ top: 0 });
  }, [tab, resultPage, resultId, caseKey, inspectorOpen]);
  // Reattach only a validated stored case. Reading it must not queue another grade.
  useEffect(() => {
    if (!savedRunId || !caseKey || tools.pending || rootController.busy || executionView ||
        rootController.observedRunId || rootController.submitUnknown || rootController.runPreparationFailure) return;
    let cancelled = false;
    void workflowApiV2.run(savedRunId).then(record => {
      const context = record.launchContext;
      if (!cancelled && record.runId === savedRunId && record.workflowId === initial.definition.workflowId &&
          context?.caseId === caseKey && sameWorkflowLaunch(context, launchContext) && record.status === "success") {
        rootController.selectRun(record);
      }
    }).catch(() => { /* A retained case snapshot remains readable after local history cleanup. */ });
    return () => { cancelled = true; };
  }, [caseKey, savedRunId, tools.pending, rootController.busy, rootController.observedRunId, executionView, rootController.submitUnknown, rootController.runPreparationFailure]);
  const [snapshot, setSnapshot] = useState<WorkflowDocumentV2 | null>(null); const [snapshotFocus, setSnapshotFocus] = useState<string | null>(null); const [snapshotPath, setSnapshotPath] = useState<string[]>([]); const [revisions, setRevisions] = useState<WorkflowRevisionSummary[]>([]);
  const [responseDrafts,setResponseDrafts]=useState<Record<string,ResponseDraft>>({});
  const [collapsedWaitingRun, setCollapsedWaitingRun] = useState<string | null>(null);
  const lastWaitingDrafts = useRef<{ runId: string; threadId: string; keys: string[] } | null>(null);
  const focusedResponse=useRef('');
  const [artifactContent, setArtifactContent] = useState<{ runId: string; value?: JsonValue; url?: string } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ runId: string; failed: boolean; message: string } | null>(null);
  const [viewZoom, setViewZoom] = useState(1); const [measurements, setMeasurements] = useState<Record<string, { width: number; height: number }>>({}); const graphRef = useRef<ReactFlowInstance<CanvasNode> | null>(null); const editorRoot = useRef<HTMLElement>(null);
  useEffect(() => {
    // Physical width changes on phones can clip the start or end. A drawer
    // only changes the usable area and must never trigger an overview fit.
    let lastWidth = window.innerWidth;
    let frame = 0;
    function fitNarrowCanvas() {
      const width = window.innerWidth;
      const previous = lastWidth;
      lastWidth = width;
      if (width === previous || Math.min(previous,width) > 600) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void graphRef.current?.fitView(overviewFitOptions));
    }
    window.addEventListener("resize", fitNarrowCanvas);
    return () => {
      window.removeEventListener("resize", fitNarrowCanvas);
      cancelAnimationFrame(frame);
    };
  }, []);
  const [initializedView, setInitializedView] = useState("");
  const [cameraReady,setCameraReady]=useState("");
  const settledViews = useRef(new Set<string>()); const pendingInitialView = useRef<string | null>(null); const panelViewport = useRef<{ key: string; viewport: CanvasViewport } | null>(null); const previousInspector = useRef(false);
  // Local navigation memory: one entry per path/context, never durable or global.
  const scopeMemory = useRef(createScopeMemoryStore());
  const pendingScopeRestore = useRef<{ viewKey: string; viewport: CanvasViewport } | null>(null);
  const [hoveredEdgeId,setHoveredEdgeId]=useState<string|null>(null);
  const [outputAddNode,setOutputAddNode]=useState<string|null>(null);
  const [autoSaving,setAutoSaving]=useState(false); const [autoSaveFailed,setAutoSaveFailed]=useState(false); const autoSaveFailure=useRef<WorkflowDefinitionV2|null>(null);
  // Keep the narrow-screen inspector below the floating controls without touching React Flow.
  useLayoutEffect(()=>{const root=editorRoot.current,body=root?.querySelector<HTMLElement>(".wf-v2-body");if(!root||!body)return;const controls=[...root.querySelectorAll<HTMLElement>(".wf-floating-left,.wf-floating-tools")];const update=()=>{const top=body.getBoundingClientRect().top;const bottom=controls.reduce((value,element)=>Math.max(value,element.getBoundingClientRect().bottom),top);root.style.setProperty("--wf-floating-bottom",`${Math.max(0,Math.round(bottom-top))}px`);};update();const observer=new ResizeObserver(update);controls.forEach(element=>observer.observe(element));window.addEventListener("resize",update);return()=>{observer.disconnect();window.removeEventListener("resize",update);};},[]);
  // The sample preview is not tied to a selection; when a node is selected it
  // opens beside it, otherwise it sits at the canvas's upper-left.
  useEffect(() => {
    if (!assistantPreviewOpen) return;
    const update = () => {
      const canvas = editorRoot.current?.querySelector<HTMLElement>(".wf-v2-canvas");
      if (!canvas) return;
      const canvasBox = canvas.getBoundingClientRect();
      const controls = editorRoot.current?.querySelector<HTMLElement>(".wf-floating-left")?.getBoundingClientRect();
      const node = selection ? canvas.querySelector<HTMLElement>(`.react-flow__node[data-id="${selection}"]`) : null;
      const nodeBox = node?.getBoundingClientRect();
      const width = Math.min(340, Math.max(280, canvasBox.width - 32));
      const left = nodeBox
        ? Math.min(Math.max(16, nodeBox.left - canvasBox.left), Math.max(16, canvasBox.width - width - 16))
        : 16;
      const topLimit = Math.max(16, canvasBox.height - 132);
      const controlsBottom = controls ? controls.bottom - canvasBox.top + 8 : 80;
      const top = Math.min(topLimit, Math.max(16, controlsBottom, nodeBox ? nodeBox.bottom - canvasBox.top + 8 : 0));
      const maxHeight = Math.max(180, canvasBox.height - top - 16);
      setAssistantPreviewPosition(current => Math.abs(current.left - left) < 1 && Math.abs(current.top - top) < 1 && current.width === width && Math.abs(current.maxHeight - maxHeight) < 1 ? current : { left, top, width, maxHeight });
    };
    update();
    const timer = window.setInterval(update, 250);
    window.addEventListener("resize", update);
    return () => { window.clearInterval(timer); window.removeEventListener("resize", update); };
  }, [assistantPreviewOpen, selection]);
  useEffect(() => {
    if (!assistantPreviewOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); setAssistantPreviewOpen(false); } };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [assistantPreviewOpen]);
  const [readyPorts, setReadyPorts] = useState<Record<string, string>>({});
  const reportPortsReady = useCallback((id: string, signature: string) => setReadyPorts(current => current[id] === signature ? current : { ...current, [id]: signature }), []);
  const drafts = useRef<JsonDraftStore>(sessionRecovery?.drafts ?? new Map());
  const pendingIdsRef = useRef<string[]>(sessionRecovery?.pendingIds ?? []);
  const [pendingIds, setPendingFields] = useState<string[]>(pendingIdsRef.current);
  const recoveryCapture = useRef<(failure: ApiAuthenticationFailure) => void>(() => undefined);
  useLayoutEffect(() => {
    recoveryCapture.current = failure => retainWorkflowSessionRecovery(ownerId, initial.definition.workflowId, controller.captureSessionRecovery(failure), drafts.current, pendingIdsRef.current);
  });
  useEffect(() => {
    if (detached) return;
    return subscribeApiAuthenticationFailure(failure => {
      if (failure.sessionUserId === ownerId) recoveryCapture.current(failure);
    });
  }, [ownerId, detached]);
  useEffect(() => { if (sessionRecovery) acknowledgeWorkflowSessionRecovery(sessionRecovery.ticket); }, [sessionRecovery]);
  const [inputFocusRequest, setInputFocusRequest] = useState(0);
  const [inputFocusPointer, setInputFocusPointer] = useState<string | null>(null);
  const pendingFields = pendingIds.filter(id => { const draft = drafts.current.get(id); if (draft?.ownerStateField && !Object.prototype.hasOwnProperty.call(definition.state.schema.properties ?? {}, draft.ownerStateField)) return false; if (!draft?.ownerNodeId) return true; const owner = definition.nodes.find(node => node.id === draft.ownerNodeId); return Boolean(owner && (!draft.ownerInputName || Object.prototype.hasOwnProperty.call(owner.inputs, draft.ownerInputName))); });
  const dirtyChangeRef = useRef(onDirtyChange); dirtyChangeRef.current = onDirtyChange;
  const editorHasDraft = controller.dirty || controller.inputDirty || pendingFields.length > 0;
  useEffect(() => { dirtyChangeRef.current?.(editorHasDraft); }, [editorHasDraft]);
  const pending = useCallback((id: string, value: boolean) => {
    const current = pendingIdsRef.current;
    const next = value ? current.includes(id) ? current : [...current, id] : current.includes(id) ? current.filter(item => item !== id) : current;
    pendingIdsRef.current = next; setPendingFields(next);
  }, []);
  function replaceRunInput(value: JsonValue, clear = false) {
    drafts.current.delete(runInputDraftId); pending(runInputDraftId, false); if(clear)controller.clearInvocationInput();else controller.replaceInput(value);
  }
  const [pendingAction, setPendingAction] = useState<"save" | "run" | "validate" | null>(null);
  // Draft validity owns this feedback: correcting or discarding the last pending edit removes it.
  const pendingError = pendingFields.length && pendingAction ? pendingAction === "save" ? "高级配置还有未应用编辑，请先应用或放弃，再保存。" : pendingAction === "run" ? "高级配置还有未完成编辑，请先修正、应用或放弃，再运行。" : "请先修正、应用或放弃高级配置编辑，再校验。" : "";
  const visibleError = pendingError || controller.error;
  useBeforeUnload(useCallback((event: BeforeUnloadEvent) => {
    if(controller.dirty || controller.inputDirty || controller.inputInvalid || pendingFields.length) { event.preventDefault(); event.returnValue = ""; }
  }, [controller.dirty,controller.inputDirty,controller.inputInvalid,pendingFields.length]));
  const allowLeave = useRef(false);
  const historyLeavePending = useRef(false);
  const blockerControl = useRef<WorkflowBlockerControl | null>(null);
  const [blockerBlocked, setBlockerBlocked] = useState(false);
  const activeDialog = dialog ?? (blockerBlocked ? "leave" : null);
  function closeDialog() {
    setDialog(null);
    blockerControl.current?.reset();
    if (historyLeavePending.current) {
      historyLeavePending.current = false;
      if (historyKey) cancelReferenceHistoryLeave(historyKey);
    }
  }
  function finishLeave() {
    allowLeave.current = true;
    historyLeavePending.current = false;
    if (blockerControl.current) blockerControl.current.proceed(); else onBack();
  }
  function requestBack() {
    if (readOnly || executionView) { onBack(); return; }
    if (editorHasDraft) setDialog("leave"); else onBack();
  }
  const pendingThread=controller.currentThread;
  const observedState=executionObservation(run,pendingThread,controller.historyExpired,controller.observedRunId);
  const observationStatus=observedState.label;
  const [selectedInterruptId,setSelectedInterruptId]=useState<string|null>(null);
  const pendingInterrupt=observedState.phase==='waiting'
    ?pendingThread?.interrupts.find(item=>item.id===selectedInterruptId)
      ??pendingThread?.interrupts.find(item=>JSON.stringify(item.graphPath??[])===JSON.stringify(safePath)&&(!invocationScoped||item.namespace===selectedInvocationGroup?.namespace))
      ??(invocationScoped?undefined:pendingThread?.interrupts.find(item=>JSON.stringify(item.graphPath??[])===JSON.stringify(safePath)))
      ??(invocationScoped?undefined:pendingThread?.interrupts[0])
    :undefined;
  // Compare the interrupt with the canvas currently on screen. Passing the
  // interrupt's own graphPath would make the identity check compare a path to
  // itself and accept a same-id node from a sibling graph.
  const waitingResponse=browserWorkflow && runWaitingResponseTarget({phase:observedState.phase,runId:run?.runId,thread:pendingThread,interrupt:pendingInterrupt,graphPath:safePath,nodeExists:Boolean(pendingInterrupt&&(!executionView||inspection)&&displayedEditor.nodes[pendingInterrupt.nodeId])});
  const responseReady=Boolean(waitingResponse);
  const responseKey = pendingInterrupt && pendingThread
    ? responseDraftStorageKey(ownerId, rootController.definition.workflowId, pendingThread.currentRunId, pendingThread.threadId, pendingInterrupt.id) : "";
  const pendingRunId = pendingThread?.currentRunId;
  useEffect(() => {
    if (!pendingThread || observedState.phase !== "waiting") return;
    const previous = lastWaitingDrafts.current;
    const continued = previous?.threadId === pendingThread.threadId && previous.runId !== pendingThread.currentRunId ? previous : null;
    const recovered: Record<string, ResponseDraft> = {};
    const keys: string[] = [];
    for (const interrupt of pendingThread.interrupts) {
      const key = responseKeyFor(pendingThread, interrupt.id);
      keys.push(key);
      let value = readResponseDraft(key, interrupt.schema);
      if (!value && continued) {
        const oldKey = responseDraftStorageKey(ownerId, rootController.definition.workflowId, continued.runId, continued.threadId, interrupt.id);
        value = readResponseDraft(oldKey, interrupt.schema);
        if (value) writeResponseDraft(key, interrupt.schema, value, pendingThread.waitExpiresAt);
      }
      if (value) recovered[key] = { value: initializeResponseDraft(interrupt.schema, value) };
    }
    if (continued) clearResponseDrafts(continued.keys);
    lastWaitingDrafts.current = { runId: pendingThread.currentRunId, threadId: pendingThread.threadId, keys };
    if (Object.keys(recovered).length) setResponseDrafts(current => ({ ...recovered, ...current }));
  }, [responseKey, pendingRunId, observedState.phase]);
  useEffect(() => {
    const previous = lastWaitingDrafts.current;
    if (!previous || previous.runId !== run?.runId || !["cancelled", "failed", "success"].includes(run.status)) return;
    lastWaitingDrafts.current = null;
    clearResponseDrafts(previous.keys);
  }, [run?.runId, run?.status]);
  const responseDraft=responseDrafts[responseKey]??{value:pendingInterrupt?initializeResponseDraft(pendingInterrupt.schema,{}):{}};
  function responseKeyFor(thread: NonNullable<typeof pendingThread>, interruptId: string) {
    return responseDraftStorageKey(ownerId, rootController.definition.workflowId, thread.currentRunId, thread.threadId, interruptId);
  }
  function clearResponseDrafts(keys: string[]) {
    for (const key of keys) removeResponseDraft(key);
    setResponseDrafts(current => Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))));
  }
  function followResumedRun() {
    if (executionView) {
      setViewingRun(false);
      setGraphPath([]);
      setSelection(null);
      setSelectedSubgraphInvocation("");
      historyReturn.current = null;
      setHistoryUrl(null);
    }
    setHistoryOpen(false);
    showTab("run");
  }
  const interruptScopes=useInterruptScopes(observedState.phase==='waiting'?pendingThread:null);
  const pendingScope=pendingInterrupt?interruptScopes.scopeFor(pendingInterrupt):undefined;
  // A nested business wait reads its exact child checkpoint. Only a root wait
  // may use the root thread's State; a child wait never falls back to it.
  const pendingScopedThread=pendingThread&&pendingInterrupt&&pendingScope?interruptScopeThread(pendingThread,pendingScope,pendingInterrupt):null;
  function graphForInterrupt(interrupt: NonNullable<typeof pendingInterrupt>): WorkflowDefinitionV2 | null {
    const path=interrupt.graphPath??[];
    try { return path.length?graphAtPath(projectionRoot.definition,path):projectionRoot.definition; } catch { return null; }
  }
  function stepsForInterrupt(interrupt: NonNullable<typeof pendingInterrupt>) {
    const path=JSON.stringify(interrupt.graphPath??[]);
    return presentRunSteps(controller.run,rootController.steps).filter(step=>JSON.stringify(step.graphPath??[])===path);
  }
  function reviewMissingFor(interrupt: NonNullable<typeof pendingInterrupt>, scope: InterruptScope): boolean {
    if (interrupt.breakpoint) return false;
    const graph=graphForInterrupt(interrupt);
    if (!graph||!graph.nodes.some(node=>node.id===interrupt.nodeId)) return true;
    if (interruptRequiresChildState(interrupt)) {
      if (scope.status!=="ready") return true;
      return reviewContextFacts(graph,scope.thread,interrupt,stepsForInterrupt(interrupt)).missing;
    }
    if (!pendingThread) return true;
    return reviewContextFacts(graph,pendingThread,interrupt,stepsForInterrupt(interrupt)).missing;
  }
  const reviewFacts=pendingInterrupt&&pendingScopedThread?reviewContextFacts(definition,pendingScopedThread,pendingInterrupt,visibleSteps):null;
  const reviewBlocked=Boolean(pendingScope?.status==="loading"||pendingScope?.status==="failed"||(reviewFacts?.missing&&!pendingInterrupt?.breakpoint));
  const pendingNode=reviewFacts?.node;
  const formPresentation=pendingInterrupt&&pendingScopedThread&&pendingNode ? responsePresentation(nodeAuthoring(pendingNode).interrupt,pendingInterrupt.schema,pendingScopedThread.state) : undefined;
  const batchReviewBlocked=pendingThread?pendingThread.interrupts.some(item=>reviewMissingFor(item,interruptScopes.scopeFor(item))):false;
  const responseTaskSelect=pendingThread&&pendingInterrupt&&pendingThread.interrupts.length>1?<label>选择待回应任务<select aria-label="选择待回应任务" value={pendingInterrupt.id} onChange={e=>{const item=pendingThread.interrupts.find(i=>i.id===e.target.value);if(item)locateResponse(item.nodeId,item.graphPath,item.id);}}>{pendingThread.interrupts.map(item=><option key={item.id} value={item.id}>{item.graphPath?.length?"子图 / ":""}{item.title} · {item.taskId?.slice(0,8)??item.id.slice(0,8)}</option>)}</select></label>:null;
  const scopeNotices: ReactNode[]=[];
  if (pendingThread) for (const item of pendingThread.interrupts) {
    if (!interruptRequiresChildState(item)) continue;
    const scope=interruptScopes.scopeFor(item);
    if (scope.status==="failed") scopeNotices.push(<p key={`${item.id}:failed`} role="alert" className="wf-review-blocked">子图「{item.title}」的审核依据读取失败：{scope.message} <button type="button" disabled={controller.busy} onClick={interruptScopes.retry}>重试读取</button></p>);
    else if (scope.status==="loading") scopeNotices.push(<p key={`${item.id}:loading`} role="status">正在读取子图「{item.title}」的审核依据…</p>);
  }
  const responseBeforeFields=pendingInterrupt?<>{responseTaskSelect}{pendingInterrupt.breakpoint?<p className="wf-field-note">调试断点无需审核依据；继续会沿用当前检查点。</p>:pendingScopedThread?<ReviewContext definition={definition} thread={pendingScopedThread} interrupt={pendingInterrupt} steps={visibleSteps}/>:null}{scopeNotices}</>:null;
  function locateNodeOnCanvas(nodeId: string) {
    const bounds = nodeBounds(displayedDefinition, displayedEditor, nodeId, measurements);
    const zoom = graphRef.current?.getViewport().zoom ?? 1;
    const panelWidth = editorRoot.current?.querySelector(".wf-v2-inspector")?.clientWidth ?? 0;
    void graphRef.current?.setCenter(bounds.x + bounds.width / 2 + panelWidth / (2 * zoom), bounds.y + bounds.height / 2, { zoom, duration: 200 });
  }
  function locateResponse(nodeId:string,path?:string[],interruptId?:string){
    setCollapsedWaitingRun(null);
    if(interruptId)setSelectedInterruptId(interruptId);
    if(path&&JSON.stringify(path)!==JSON.stringify(safePath)){
      focusedResponse.current='';
      const needsFrozenTarget=!executionView&&expectsFrozenReferences&&!nodeAtGraphPath(rootController.definition,path,nodeId);
      if(needsFrozenTarget){
        const loadingMessage="正在读取本次运行的固定引用快照，请稍后进入回应。";
        if(!nodeAtGraphPath(runTabDefinition,path,nodeId)){
          controller.setError(runReferencesLoading||!rootController.runSnapshot
            ?loadingMessage
            :"本次运行的固定引用快照未包含此回应节点。请查看运行详情。");
          return;
        }
        controller.setError(current=>current===loadingMessage?"":current);
        navigateGraph(path,{context:"history",selectNodeId:nodeId});
        setViewingRun(true);
      }else{
        navigateGraph(path);
      }
      return;
    }
    setBubblesOpen(true);setInspectorOpen(false);setHistoryOpen(false);setSelection(nodeId);setEdgeSelection(null);
    const point=displayedEditor.nodes[nodeId];if(!point)return;
    // Let the history drawer close before React Flow measures the available height.
    requestAnimationFrame(()=>{void graphRef.current?.fitBounds({x:point.x-30,y:point.y-110,width:Math.max(measurements[nodeId]?.width??240,330)+60,height:(measurements[nodeId]?.height??150)+560},{padding:.08,duration:220});});
  }
  useEffect(()=>{
    const key=responseKey;
    if(!key||!waitingResponse||focusedResponse.current===key||executionView||historyOpen)return;
    focusedResponse.current=key;
    const frame=requestAnimationFrame(()=>locateResponse(waitingResponse.nodeId));return()=>cancelAnimationFrame(frame);
  },[responseKey,responseReady,JSON.stringify(safePath),executionView,historyOpen]);
  const nestedWaiting=browserWorkflow && observedState.phase==='waiting'?pendingThread?.interrupts.filter(item=>(item.graphPath?.length??0)>safePath.length&&safePath.every((id,index)=>item.graphPath?.[index]===id)):[];
  const waitingBubble=nestedWaiting?.length&&pendingThread&&JSON.stringify(pendingInterrupt?.graphPath??[])!==JSON.stringify(safePath)?{
    runId:pendingThread.currentRunId,nodeId:nestedWaiting[0].graphPath![safePath.length],content:<div className="wf-response-bubble-body nowheel"><strong>子图内部有 {nestedWaiting.length} 项等待回应</strong>{nestedWaiting.map(item=><button key={item.id} onClick={()=>locateResponse(item.nodeId,item.graphPath,item.id)}>进入回应：{item.title}</button>)}</div>
  }:pendingInterrupt&&pendingThread&&waitingResponse?{
    runId:pendingThread.currentRunId,nodeId:pendingInterrupt.nodeId,
    content:pendingScope?.status==="loading"?<div className="wf-response-bubble-body nowheel"><strong>{pendingInterrupt.title}</strong>{responseTaskSelect}<p role="status">正在读取此子图的冻结流程数据…</p></div>:pendingScope?.status==="failed"?<div className="wf-response-bubble-body nowheel"><strong>{pendingInterrupt.title}</strong>{responseTaskSelect}<p role="alert" className="wf-review-blocked">{pendingScope.message}</p><p className="wf-field-note">未核对当前子图检查点前不能提交回应。</p><button type="button" disabled={controller.busy} onClick={interruptScopes.retry}>重试读取审核依据</button></div>:<NodeResponseForm submitLabel={pendingNode ? nodeAuthoring(pendingNode).interrupt?.submitLabel : undefined} presentation={formPresentation} beforeFields={responseBeforeFields} additionalActions={pendingThread.interrupts.length>1?<button type="button" disabled={controller.busy||batchReviewBlocked||pendingThread.interrupts.some(item=>{if(item.breakpoint)return false;const draft=responseDrafts[responseKeyFor(pendingThread,item.id)];const value=draft?.value??initializeResponseDraft(item.schema,{});return Boolean(draft?.invalid)||!validateSchemaValue(item.schema,value).valid;})} onClick={() => {
        const values = Object.fromEntries(pendingThread.interrupts.map(item => [item.id, responseDrafts[responseKeyFor(pendingThread, item.id)]?.value ?? (item.breakpoint ? {} : initializeResponseDraft(item.schema, {}))]));
        void controller.resumeThread(pendingThread, values).then(ok => {
          if (ok) {
            clearResponseDrafts(pendingThread.interrupts.map(item => responseKeyFor(pendingThread, item.id)));
            followResumedRun();
          }
        });
      }}>提交全部已填写回应并继续</button>:null} key={responseKey} title={`${pendingInterrupt.title}${pendingThread.interrupts.length>1?` · 待回应 ${pendingThread.interrupts.length} 项`:""}`} schema={pendingInterrupt.schema} value={responseDraft.value} busy={controller.busy} breakpoint={pendingInterrupt.breakpoint} batchOnly={pendingThread.interrupts.length>1&&pendingThread.interrupts.some(item=>item.breakpoint)}
      onChange={value => {
        setResponseDrafts(current => ({ ...current, [responseKey]: { value } }));
        writeResponseDraft(responseKey, pendingInterrupt.schema, value, pendingThread.waitExpiresAt);
      }}
      onInvalid={invalid=>setResponseDrafts(current=>({...current,[responseKey]:{...(current[responseKey]??{value:responseDraft.value}),invalid}}))}
      onSubmit={async response => {
        if (responseDraft.invalid) return false;
        const ok = await controller.resumeThread(pendingThread, { [pendingInterrupt.id]: response });
        if (ok) {
          clearResponseDrafts([responseKey]);
          followResumedRun();
        }
        return ok;
      }} contextMissing={reviewBlocked} onCancel={()=>setPendingConfirm({title:"取消本次执行？",message:"已完成的步骤会保留，等待中的回应不会提交。",confirmLabel:"确认取消",danger:true,onConfirm:()=>void controller.cancel()})}/>
  }:undefined;
  const waitingNode = waitingBubble && displayedDefinition.nodes.find(node => node.id === waitingBubble.nodeId);
  const waitingPoint = waitingNode && displayedEditor.nodes[waitingNode.id];
  const displayedTransitions = useMemo(() => [...displayedDefinition.transitions, ...sendTargetRelations(displayedDefinition)], [displayedDefinition]);
  const failureTarget = run ? runFailureTarget(run, controller.steps, runScopeDefinition ?? undefined) : undefined;
  const activeNodeIds = new Set(run?.status === "running" ? visibleSteps.filter(step => step.status === "running").map(step => step.nodeId) : []);
  const selectedNode = displayedDefinition.nodes.find(item => item.id === selection); const selectedEdge = displayedTransitions.find(item => item.id === edgeSelection); const selectedSend = selectedEdge?.id === sendTargetEdgeId(selectedEdge?.from ?? ""); const inspectorVisible = inspectorOpen && (tab !== "node" || Boolean(selectedNode || selectedEdge));
  const [referencePicker, setReferencePicker] = useState<{ mode: "create"; position?: { x: number; y: number }; edgeId?: string } | { mode: "edit"; nodeId: string } | null>(null);
  const [referenceUpgrade, setReferenceUpgrade] = useState<{ nodeId: string; initialRevision?: number; environmentRef?: string } | null>(null);
  const [referenceNotice, setReferenceNotice] = useState("");
  const [referenceTarget, setReferenceTarget] = useState<ReferenceOpenRequest | null>(null);
  const referenceTargetDirty = useRef(false);
  const referenceStoreRef = useRef<ReferenceDocumentStore | null>(null);
  if (!referenceStoreRef.current) referenceStoreRef.current = new ReferenceDocumentStore();
  const referenceStore = referenceStoreRef.current;
  const referenceDocuments = useSyncExternalStore(referenceStore.subscribe, referenceStore.getSnapshot);
  const [referenceSummaries, setReferenceSummaries] = useState<Record<string, WorkflowReferenceTargetInfo>>({});
  const [referenceSummaryRefresh, setReferenceSummaryRefresh] = useState(0);
  // Runs and read-only packages have their own frozen targets. Only a live
  // document needs the viewer's library to validate its references.
  const rootReferenceUsages = useMemo(() => executionView || frozenRefs ? [] : workflowReferenceUsages(rootController.definition), [executionView, frozenRefs, rootController.definition]);
  const referenceDocumentsToLoad = useMemo(() => referenceDocumentPlan(rootReferenceUsages), [rootReferenceUsages]);
  const referenceValidation = useMemo(
    () => validateWorkflowReferenceUsages(rootReferenceUsages, rootController.definition, referenceDocuments),
    [rootReferenceUsages, rootController.definition, referenceDocuments],
  );
  const referenceLoading = referenceValidation.loading;
  const referenceUnavailable = referenceValidation.unavailable.length > 0;
  const referenceSaveBlocked = referenceValidation.saveBlocked;
  useEffect(() => {
    if (!referenceSaveBlocked && referenceNotice.includes("待修复草稿")) setReferenceNotice("");
  }, [referenceSaveBlocked, referenceNotice]);
  const referenceDocumentFor = (node: WorkflowNodeV2): ReferenceDocumentState | undefined => {
    const reference = workflowReferenceInNode(node);
    if (!reference) return undefined;
    return frozenRefs ? frozenRefs.resolve(reference.workflowId, reference.revision)
      : referenceDocuments[referenceDocumentKey(reference.workflowId, reference.revision)];
  };
  const referenceSummaryFor = (node: WorkflowNodeV2): WorkflowReferenceTargetInfo | undefined => referenceSummaries[`${JSON.stringify(safePath)}:${node.id}`];
  const referenceNameFor = (node: WorkflowNodeV2): string | undefined => {
    const state = referenceDocumentFor(node);
    return state?.status === "ready" ? state.document.definition.name : referenceSummaryFor(node)?.name;
  };
  function nodeSubgraphNav(node: WorkflowNodeV2): { label: string; description: string; onClick: () => void } | undefined {
    if (node.type !== "core.subgraph") return undefined;
    const child = graphInNode(node);
    if (child) return { label: "查看历史子图", description: "只读查看原子图结构", onClick: () => navigateGraph([...safePath, node.id]) };
    const reference = workflowReferenceInNode(node);
    if (!reference) return undefined;
    if (executionView) {
      return {
        label: "历史只读画布不可用",
        description: `本 Run 缺少目标版本 ${reference.revision} 的冻结定义；不会打开目标当前版本`,
        onClick: () => controller.setError("此 Run 的冻结引用快照缺失，无法打开当时的只读画布；不会回退到目标当前最新版本。"),
      };
    }
    return { label: "打开目标工作流", description: `${referenceNameFor(node) ?? "固定版本目标"} · 版本 ${reference.revision} · 环境 ${reference.environmentRef}`, onClick: () => openReferenceTarget(node) };
  }
  const referencePickerNode = referencePicker?.mode === "edit" ? definition.nodes.find(node => node.id === referencePicker.nodeId) : undefined;
  const referencePickerTarget = referencePickerNode ? workflowReferenceInNode(referencePickerNode) : undefined;
  const referenceUpgradeNode = referenceUpgrade ? definition.nodes.find(node => node.id === referenceUpgrade.nodeId) : undefined;
  const referenceUpgradeTarget = referenceUpgradeNode ? workflowReferenceInNode(referenceUpgradeNode) : undefined;
  useEffect(() => {
    // A target can be saved in another tab while this editor stays mounted.
    // Refresh the lightweight relation summaries on focus so a newer revision
    // becomes visible; the pinned definition itself is never replaced.
    const refresh = () => setReferenceSummaryRefresh(value => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    if (detached || executionView) return;
    let active = true;
    void workflowApiV2.references(rootController.definition.workflowId, rootController.definition.revision).then(result => {
      if (!active) return;
      const next: Record<string, WorkflowReferenceTargetInfo> = {};
      for (const item of result.items) next[`${JSON.stringify(item.graphPath)}:${item.nodeId}`] = item.target;
      setReferenceSummaries(next);
    }).catch(() => { /* supplemental names/status; the selected target is read independently */ });
    return () => { active = false; };
  }, [detached, executionView, rootController.definition.workflowId, rootController.definition.revision, referenceSummaryRefresh]);
  useEffect(() => {
    const root = editorRoot.current;
    if (!root) return;
    if (referenceTarget) root.setAttribute("inert", "");
    else root.removeAttribute("inert");
    return () => { root.removeAttribute("inert"); };
  }, [referenceTarget]);
  useEffect(() => {
    if (!referenceTarget) { referenceTargetDirty.current = false; return; }
    if (snapshotRun) { setReferenceTarget(null); return; }
    // A packaged child has no independent /works route. Keep the original URL.
    if (frozenRefs) return;
    openReferenceHistory({
      key: referenceOverlayKey(referenceTarget),
      targetWorkflowId: referenceTarget.workflowId,
      canHistoryClose: () => !referenceTargetDirty.current,
      onHistoryClose: () => {
        setReferenceTarget(current => current && referenceOverlayKey(current) === referenceOverlayKey(referenceTarget) ? null : current);
        refreshReferenceDocument(referenceTarget.workflowId, referenceTarget.revision);
      },
    });
    return () => releaseReferenceHistory(referenceOverlayKey(referenceTarget));
  }, [referenceTarget, frozenRefs, snapshotRun]);
  useEffect(() => {
    if (!historyKey) return;
    // Browser Back uses this editor's ordinary leave dialog. The global history
    // adapter only asks after it has restored the target URL and confirmed that
    // closing this level would discard a draft.
    return registerReferenceHistoryLeave(historyKey, () => {
      if (!editorHasDraft) return false;
      historyLeavePending.current = true;
      setDialog("leave");
      return true;
    });
  }, [historyKey, editorHasDraft]);
  useEffect(() => {
    // Load every fixed target in the whole document, not only the selected
    // node. Selection and graph navigation are presentation state and must not
    // decide whether a save can be validated. There is deliberately no cleanup:
    // the store keeps one request per key and settles it even after the panel
    // closes, so a navigation must never leave a permanent loading entry.
    for (const target of referenceDocumentsToLoad) {
      referenceStore.ensure(target.key, loadReferenceDocument(target.workflowId, target.revision));
    }
  }, [referenceDocumentsToLoad, referenceStore]);
  const presentedRunError = run?.error && run.status !== "cancelled" && run.error.code !== "WAIT_EXPIRED"
    ? presentExecutionError(run.error, { savedAt: run.createdAt, canLocateNode: browserWorkflow ? Boolean(failureTarget) : undefined })
    : undefined;
  const emptyCanvas = !Object.keys(definition.inputSchema.properties??{}).length && !Object.keys(definition.outputBindings).length && safePath.length === 0 && !startCardsDismissed && !executionView && !readOnly && definition.nodes.length <= 2 && definition.nodes.every(node => node.type === "core.start" || node.type === "core.end");
  const environment = controller.environments.find(item => item.environmentRef === controller.environmentRef);
  const activeVariableValues = useMemo(() => {
    const values: Record<string, string | number | boolean> = { ...(environment?.variables ?? {}) };
    for (const variable of variableConfiguration?.variables ?? []) {
      values[variable.key] = variable.value;
      if (variableEnvironmentId && Object.prototype.hasOwnProperty.call(variable.overrides ?? {}, variableEnvironmentId)) values[variable.key] = (variable.overrides ?? {})[variableEnvironmentId];
    }
    return values;
  }, [environment, variableConfiguration, variableEnvironmentId]);
  const activeEnvironment = useMemo(() => environment ? { ...environment, providers: userModelProviders(environment.providers), variables: activeVariableValues } : undefined, [environment, activeVariableValues]);
  const nodePreflightIssues = useMemo(() => {
    if (readOnly) return new Map<string, RunPreflightIssue>();
    const issues = preflightIssuesForReadyCatalog(
      runPreflight({ definition, input: controller.input, environment: activeEnvironment, tools: controller.tools, operations, variableValues: activeVariableValues }),
      controller.toolsLoaded && !controller.toolsLoading,
    );
    const byNode = new Map<string, RunPreflightIssue>();
    for (const issue of issues) {
      if (!issue.nodeId) continue;
      if (!byNode.has(issue.nodeId)) byNode.set(issue.nodeId, issue);
    }
    return byNode;
  }, [definition, controller.input, controller.tools, controller.toolsLoading, controller.toolsLoaded, operations, activeEnvironment, activeVariableValues, readOnly]);
  const envAvailability = environmentAvailability({ status: controller.initialLoadStatus, environments: controller.environments, selectedRef: controller.environmentRef });
  const resourcesLoading = envAvailability === "loading" || (envAvailability === "ready" && (controller.toolsLoading || (!controller.toolsLoaded && !controller.toolsError)));
  const resourcesReady = browserWorkflow && controller.initialLoadStatus === "ready" && Boolean(environment) && controller.toolsLoaded && !controller.toolsLoading && !controller.toolsError;
  const resourcesBlockedMessage = executionBlocked || (controller.toolsError ? "工具目录加载失败，请重试加载后再运行。"
    : controller.initialLoadStatus === "failed" ? "工作流服务暂时不可用，请重试连接后再运行。"
    : envAvailability === "unavailable" ? `所选运行环境「${controller.environmentRef}」不可用或未授权，无法加载工具。`
    : "正在加载资源与工具目录，完成后即可运行。");
  const unresolved = unresolvedCapabilities(rootController.definition);
  const localApi=browserWorkflow&&workflowApiV2 instanceof BrowserWorkflowApi?workflowApiV2:null;
  const currentDefinition=rootController.definition;
  const [runPlan,setRunPlan]=useState<import("../../browser/runConsent").RunPlan>();
  useEffect(()=>{
    let active=true;
    setRunPlan(undefined);
    if(runDialogOpen && localApi)void localApi.previewRun(currentDefinition,rootController.input).then(value=>{
      if(active)setRunPlan(value);
    }).catch(reason=>{if(active){setRunDialogOpen(false);rootController.setError(reason instanceof Error?reason.message:"请先检查运行资源。")}});
    return ()=>{active=false};
  },[runDialogOpen,localApi,currentDefinition,rootController.input]);
  const [resourceHints,setHints]=useState<WorkflowDocumentV2["resourceHints"]>([]);
  const [changing,setChanging]=useState<{node:WorkflowNodeV2;tool?:WorkflowTool;target?:string}>();
  useEffect(()=>{
    let live=true;
    setHints([]);
    if(localApi&&!detached)void localApi.get(currentDefinition.workflowId).then(doc=>{if(live)setHints(doc.resourceHints)}).catch(()=>undefined);
    return ()=>{live=false};
  },[localApi,detached,currentDefinition.workflowId,currentDefinition.revision]);
  const referenceKey=JSON.stringify([currentDefinition.workflowId,...currentDefinition.nodes.map(workflowReferenceInNode).filter(Boolean)]);
  useEffect(()=>{
    let live=true;
    setChildDocs([]);
    if(!localApi||detached||!currentDefinition.nodes.some(n=>n.type==="core.subgraph"))return;
    void localApi.packageSource({definition:currentDefinition,editor:rootController.editor},false)
      .then(pack=>{if(live)setChildDocs(pack.children)})
      .catch(()=>{if(live)setChildDocs([])});
    return ()=>{live=false}
  },[localApi,detached,referenceKey]);
  const activePack={format:"eduflow.workflow" as const,version:1 as const,root:{definition:currentDefinition,editor:rootController.editor},children:childDocs};
  const pendingCount=packageNeeds(activePack).length+packageVariables(activePack).filter(k=>!(k in activeVariableValues)).length;
  const [setupOpen,openSetup]=useState(false);
  const connected=useWorkflowSetup(ownerId,!!localApi&&!detached,controller.tools);
  const requiredConnections=neededConnections(ownerId,connected,[currentDefinition,...childDocs.map(d=>d.definition)]);
  // Imported placeholders are configured together through the package dialog.
  const pendingModels = new Set(packageNeeds(activePack).filter(need => need.kind==="model").map(need => need.key));
  const missingModels = definition.nodes.filter(node => node.type === "core.llm" &&
    !pendingModels.has(String(node.config.providerRef)) &&
    !activeEnvironment?.providers.some(provider => provider.ref === node.config.providerRef &&
      provider.modelRefs.includes(String(node.config.modelRef ?? ""))));
  const blockedCount = missingModels.length + requiredConnections.filter(c=>c.state==="不可用"||c.state==="待配置").length;
  const runNotice=useMemo(()=>localApi?outgoingNotice([currentDefinition,...childDocs.map(d=>d.definition)],activeEnvironment,controller.tools):"",[localApi,currentDefinition,childDocs,activeEnvironment,controller.tools]);
  const selectedTool = selectedNode?.type === "core.tool" ? controller.tools.find(tool => tool.ref === selectedNode.config.toolRef) : undefined;
  const highlightedEdgeTarget = displayedDefinition.transitions.find(edge => edge.id === (hoveredEdgeId ?? edgeSelection))?.to;
  const showExecution = snapshotControls ? snapshotControls.showTrace || bubblesOpen : executionView;
  const showRun = showExecution || (run?.revision === definition.revision && !controller.definitionDirty);
  const nodes = useMemo<CanvasNode[]>(() => displayedDefinition.nodes.map((node,index) => {
    const missingModel = missingModels.some(item => item.id === node.id);
    const tool = node.type === "core.tool" || node.type === "core.tool_dispatch" ? controller.tools.find(item => item.ref === node.config.toolRef) : undefined;
    const reference = workflowReferenceInNode(node);
    const summary = nodeCardSummary(node, { operationLabel: operations?.[String(node.config.operationRef ?? "")]?.label, toolName: tool?.name, modelName: String(node.config.modelRef ?? ""), outputCount: node.type==="core.function" ? Object.keys(node.writes).length : nodeOutputKeys(node).length, ...(reference ? { referenceName: referenceNameFor(node), referenceRevision: reference.revision } : {}) });
    const step = executionByNode.get(node.id);
    const refs = new Set([node.config.toolRef, ...Array.isArray(node.config.allowedToolRefs) ? node.config.allowedToolRefs : []]);
    const related = requiredConnections.filter(c => c.tools.some(t => refs.has(t.ref)));
    const connection = related.find(c => c.state === "不可用" || c.state === "待配置")
      ?? related.find(c => c.state === "待验证");
    const batch= node.type==="control.send"?node:displayedDefinition.nodes.find(n=>n.type==="control.send"&&n.config.target===node.id);
    const total=batch&&showRun?Number((executionByNode.get(batch.id)?.output as {batchCount?:number}|undefined)?.batchCount):0;
    const jobs=total&&batch?visibleSteps.filter(s=>s.nodeId===batch.config.target):[];
    const finished=jobs.filter(stepSucceeded).length;
    const failed=jobs.filter(s=>s.status==="failed").length;
    const progress=total&&jobs.length<=total?("完成 "+finished+"/"+total+" 批"+(failed?" · 失败 "+failed:"")):"";
    const waiting = (pendingInterrupt?.nodeId === node.id && JSON.stringify(pendingInterrupt.graphPath ?? []) === JSON.stringify(safePath))
      || nestedWaiting?.some(item => item.graphPath?.[safePath.length] === node.id);
    const joinPredecessors = node.type === "control.join" && node.config.strategy !== "any" && Array.isArray(node.config.waitFor)
      ? node.config.waitFor.filter((item): item is string => typeof item === "string") : [];
    const completed = showRun && !step ? joinPredecessors.filter(id => stepSucceeded(executionByNode.get(id))).length : 0;
    const retried = showRun && step && stepSucceeded(step) ? Math.max(step.attempt - 1, 0) : 0;
    return {
      id: node.id,
      type: "workflowV2",
      measured: measurements[node.id],
      position: displayedEditor.nodes[node.id] ?? { x: 80 + index * 240, y: 160 },
      selected: selection === node.id,
      data: {
        spotlight: spotlightNodeId === node.id,
        edgeTarget: highlightedEdgeTarget === node.id,
        needsFix: detached && hasPendingResource(node) ? undefined : connection&&(connection.state==="待配置"||connection.state==="不可用")?connection.state:hasPendingResource(node)?"请配置自己的模型或工具":nodeIssueReason(nodePreflightIssues.get(node.id)),
        onPortsReady: reportPortsReady,
        outletLabels: Object.fromEntries(outlets(node).map(outlet => [outlet, visibleOutletLabel(node, outlet)])),
        label: node.label, type: node.type, summary: progress || (connection?.state==="待验证"?summary.text+" · 待验证":summary.text), summaryMono: summary.mono,
        active: showRun && activeNodeIds.has(node.id),
        status: waiting ? "waiting" : showRun ? (activeNodeIds.has(node.id) ? "running" : stepSucceeded(step) ? "completed" : step?.status) : undefined,
        statusText: step?.recovery?(step.recovery.mode==="failure"?"已转失败分支":"暂不可用"):completed > 0 ? `已完成 ${completed}/${joinPredecessors.length}` : retried ? `成功 · 重试 ${retried} 次` : undefined,
        onConfigure: () => { setSelection(node.id); setEdgeSelection(null); setNodeTab("config"); showTab("node"); },
        onDelete: readOnly ? undefined : () => deleteNode(node.id),
        failed: showRun && failureTarget?.nodeId === node.id,
        missingModel,
        onAddModel: missingModel && !readOnly ? () => openModelForNode(node.id) : undefined,
        outlets: outlets(node),
        sources: Object.fromEntries(displayedTransitions.filter(edge => edge.from === node.id && displayedEditor.edges[edge.id]?.routing?.source).map(edge => [edge.outlet, displayedEditor.edges[edge.id].routing!.source!])),
        targets: displayedTransitions
          .filter(edge => edge.to === node.id)
          .map((edge, index, list) => ({ id: edge.id, placement: displayedEditor.edges[edge.id]?.routing?.target ?? { side: "left", offset: (index + 1) / (list.length + 1) } })),
      },
    };
  }), [detached, requiredConnections, missingModels, visibleSteps, displayedDefinition, displayedTransitions, displayedEditor, selection, spotlightNodeId, highlightedEdgeTarget, activeNodeIds, showRun, failureTarget?.nodeId, controller.definitionDirty, controller.tools, run?.revision, definition.revision, measurements, executionByNode, readOnly, showExecution, reportPortsReady, pendingInterrupt?.nodeId, pendingInterrupt?.graphPath, nestedWaiting, activeEnvironment, nodePreflightIssues, referenceDocuments, referenceSummaries, frozenRefs, operations]);
  const hints=useMemo(()=>edgeHints(displayedDefinition),[displayedDefinition]);
  const edges = useMemo<Edge[]>(() => displayedTransitions.map(edge => ({ id: edge.id, reconnectable: readOnly ? false : edge.id===sendTargetEdgeId(edge.from)?"target":true, source: edge.from, target: edge.to, sourceHandle: edge.outlet, targetHandle: `target-${edge.id}`, label: transitionLabel(displayedDefinition.nodes.find(node => node.id === edge.from), edge.outlet)||hints.get(edge.id), type: "editable", markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 }, style: edge.id===sendTargetEdgeId(edge.from)?{strokeDasharray:"6 5"}:undefined, selected: edge.id === edgeSelection, animated: showRun && activeNodeIds.has(edge.from), data: { routing: displayedEditor.edges[edge.id]?.routing, zoom: viewZoom, hovered: hoveredEdgeId === edge.id, insertable: edge.id !== sendTargetEdgeId(edge.from), sourceBounds: nodeBounds(displayedDefinition, displayedEditor, edge.from, measurements), targetBounds: nodeBounds(displayedDefinition, displayedEditor, edge.to, measurements) }, className: edge.id === edgeSelection ? "wf-v2-diagnostic-edge" : undefined })), [displayedDefinition, displayedTransitions, displayedEditor, measurements, readOnly, activeNodeIds, showRun, edgeSelection, viewZoom, hoveredEdgeId, controller.definitionDirty, run?.revision]);
  function canvasRegion(stage:HTMLElement){
    const box=(selector:string)=>editorRoot.current?.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
    return overviewRegion(stage.getBoundingClientRect(),
      box(".wf-v2-inspector:not(.closed), [data-wf-side-panel]:not([hidden])"),
      box(".wf-feedback"),box(".wf-canvas-toolbar"),
      [...editorRoot.current?.querySelectorAll<HTMLElement>(".wf-floating-left,.wf-floating-tools")??[]]
        .map(control=>control.getBoundingClientRect()));
  }
  function fitCanvas(){
    const stage=editorRoot.current?.querySelector<HTMLElement>(".wf-v2-graph-stage");
    const graph=graphRef.current;
    if(!stage || !graph || !nodes.length)return;
    manualCamera();
    const {width,height,offset}=canvasRegion(stage);
    const view=getViewportForBounds(graph.getNodesBounds(graph.getNodes()),width,height,
      overviewFitOptions.minZoom,overviewFitOptions.maxZoom,overviewFitOptions.padding);
    void graph.setViewport({...view,y:view.y+offset},{duration:window.matchMedia("(prefers-reduced-motion: reduce)").matches?0:220});
  }
  // Root canvases open in overview. An embedded graph can author a readable
  // starting view and still offer the full overview through the canvas toolbar.
  useEffect(() => {
    const key = pendingInitialView.current;
    const instance = graphRef.current;
    const stage = editorRoot.current?.querySelector<HTMLElement>(".wf-v2-graph-stage");
    if (!key || key !== canvasViewKey || !instance || !stage || !nodes.length) return;
    if (nodes.some(node => !measurements[node.id])) return;
    const frame = requestAnimationFrame(() => {
      const {width,height,offset}=canvasRegion(stage);
      if (!width || !height || graphRef.current !== instance) return;
      pendingInitialView.current = null;
      const reveal=()=>{
        if(graphRef.current!==instance)return;
        settledViews.current.add(key);
        setCameraReady(key);
      };
      if (resolvedInitialFocus || safePath.length && editor.viewport){reveal();return}
      const bounds = getNodesBounds(nodes);
      let viewport = editor.viewport && {...editor.viewport,y:editor.viewport.y-offset};
      if (width <= 600) {
        const entry = nodes.find(node => node.id === displayedDefinition.entryNodeId);
        const compact = getViewportForBounds(bounds, width, height, overviewFitOptions.minZoom, 1, overviewFitOptions.padding);
        viewport = compact.zoom >= .38 ? compact : getViewportForBounds(entry ? getNodesBounds([entry]) : bounds, width, height, .85, 1, overviewFitOptions.padding);
      } else if (!viewport || !viewportShowsBounds(viewport, bounds, {left:0,top:0,right:width,bottom:height})) {
        viewport = getViewportForBounds(bounds, width, height, overviewFitOptions.minZoom, overviewFitOptions.maxZoom, overviewFitOptions.padding);
      }
      void instance.setViewport({...viewport,y:viewport.y+offset}).then(reveal);
    });
    return () => cancelAnimationFrame(frame);
  }, [canvasViewKey, initializedView, nodes, measurements, resolvedInitialFocus, displayedDefinition.entryNodeId, safePath.length, editor.viewport]);
  // The panel pans aside only while it is open; closing it returns to the pre-panel viewport.
  useLayoutEffect(() => {
    const open = inspectorOpen && tab !== "run" && (tab !== "node" || Boolean(selectedNode || selectedEdge));
    if (open && !previousInspector.current && graphRef.current) panelViewport.current = { key: canvasViewKey, viewport: graphRef.current.getViewport() };
    else if (!open && previousInspector.current) {
      const saved = panelViewport.current;
      panelViewport.current = null;
      if (saved && saved.key === canvasViewKey) void graphRef.current?.setViewport(saved.viewport, { duration: 200 });
    }
    previousInspector.current = open;
  }, [inspectorOpen, tab, selectedNode, selectedEdge, canvasViewKey]);
  useEffect(() => {
    const runActive = Boolean(run && !["success","failed","cancelled","continued"].includes(run.status));
    if (readOnly || executionView || referenceTarget || referenceSaveBlocked || !controller.dirty || controller.busy || pendingFields.length || runActive) return;
    // One visible failure per document revision; a further edit or Cmd/Ctrl+S retries.
    if (autoSaveFailure.current === definition) return;
    if (autoSaveFailure.current) { autoSaveFailure.current = null; setAutoSaveFailed(false); }
    const timer = window.setTimeout(() => {
      setAutoSaving(true); setAutoSaveFailed(false);
      void controller.saveDocument({ silent: true }).then(saved => { if (!saved) { autoSaveFailure.current = definition; setAutoSaveFailed(true); } }).finally(() => setAutoSaving(false));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [readOnly, executionView, referenceTarget, referenceSaveBlocked, controller.dirty, controller.busy, controller.saveDocument, pendingFields.length, definition, editor, run]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (referenceTarget) return;
      handleWorkflowShortcut(event, {
        readOnly,
        pendingFieldCount: pendingFields.length,
        activeElement: document.activeElement,
        save: () => {
          if (blockReferenceMutation("save")) return;
          void controller.saveDocument().then(saved => { if (saved) { autoSaveFailure.current = null; setAutoSaveFailed(false); } });
        },
        reportPendingFields: () => controller.setError("高级配置还有未应用的编辑，请先应用或放弃，再保存。"),
        undo: controller.undo,
        redo: controller.redo,
      });
    }
    // Focus can fall back to body when a field row disappears, so the listener
    // must live on window rather than on the editor root.
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [controller, readOnly, pendingFields.length, referenceTarget, referenceSaveBlocked, referenceValidation, definition]);
  useEffect(() => {
    const body = document.body;
    liveWorkflowEditorCount += 1;
    body.classList.add("workflow-live-active");
    return () => {
      liveWorkflowEditorCount = Math.max(0, liveWorkflowEditorCount - 1);
      if (liveWorkflowEditorCount === 0) body.classList.remove("workflow-live-active");
    };
  }, []);
  useEffect(() => { if (narrow && historyOpen) setInspectorOpen(false); }, [narrow, historyOpen]);
  useEffect(() => { const media = window.matchMedia("(max-width: 900px)"); const update = () => { setNarrow(media.matches); if (media.matches) setPaletteOpen(false); }; media.addEventListener("change", update); return () => media.removeEventListener("change", update); }, []);
  function navigateGraph(path: string[], options?: { context?: WorkflowScopeContext; selectNodeId?: string | null }) {
    // Same-path navigation keeps the old "dismiss the panel" behaviour; it is
    // not a scope change and must not replace the remembered parent state.
    if (JSON.stringify(path) === JSON.stringify(safePath)) {
      setSelection(null); setEdgeSelection(null); setInspectorOpen(false);
      return;
    }
    const currentContext: WorkflowScopeContext = executionView ? "history" : "edit";
    const targetContext = options?.context ?? currentContext;
    const workflowId = rootController.definition.workflowId;
    const view = graphRef.current?.getViewport();
    if (view) scopeViews.current.set(canvasIdentity, view);
    const currentUi: WorkflowScopeUi = {
      selection, edgeSelection,
      inspectorOpen: scopeUiHasVisiblePanel({ selection, edgeSelection, inspectorOpen, tab }),
      tab, nodeTab, selectedStepId,
      ...(view ? { viewport: view } : {}),
    };
    scopeMemory.current.save(scopeMemoryKey(workflowId, safePath, currentContext, currentContext === "history" ? run?.runId ?? null : null), currentUi);

    let targetGraph: WorkflowDefinitionV2 | undefined;
    try { targetGraph = graphAtPath(options?.context === "history" || executionView ? runTabDefinition : rootController.definition, path); } catch { targetGraph = undefined; }
    if (!targetGraph) {
      controller.setError("该节点没有内嵌子图。固定版本引用请使用“打开目标工作流”入口。");
      return;
    }
    const graphIndex = {
      nodeIds: new Set(targetGraph?.nodes.map(node => node.id) ?? []),
      transitionIds: new Set(targetGraph?.transitions.map(edge => edge.id) ?? []),
    };
    const targetKey = scopeMemoryKey(workflowId, path, targetContext, targetContext === "history" ? run?.runId ?? null : null);
    const nextUi = navigationScopeUi(scopeMemory.current.read(targetKey), { tab, nodeTab }, graphIndex, options?.selectNodeId);
    const modeKey = targetContext === "history" ? `run:${run?.runId ?? "loading"}` : "draft";
    const targetViewKey = `${workflowId}:${modeKey}:${JSON.stringify(path)}`;
    const targetIdentity = `${workflowId}:${modeKey}:${definition.revision}:${JSON.stringify(path)}`;
    const targetViewport = nextUi.viewport ?? scopeViews.current.get(targetViewKey) ?? scopeViews.current.get(targetIdentity);

    setGraphPath(path);
    setSelection(nextUi.selection); setEdgeSelection(nextUi.edgeSelection);
    setTab(nextUi.tab); setNodeTab(nextUi.nodeTab); setSelectedStepId(nextUi.selectedStepId);
    setInspectorOpen(nextUi.inspectorOpen);
    // A restored panel already sits beside the restored camera. Suppress the
    // panel's own "pan back on close" bookkeeping so the two restores cannot
    // overwrite each other or accumulate a second translation.
    previousInspector.current = nextUi.inspectorOpen;
    panelViewport.current = null;
    if (targetViewport) {
      scopeViews.current.set(targetViewKey, targetViewport);
      scopeViews.current.set(targetIdentity, targetViewport);
      pendingScopeRestore.current = { viewKey: targetViewKey, viewport: targetViewport };
      setViewZoom(targetViewport.zoom);
    } else {
      pendingScopeRestore.current = null;
    }
  }
  function locateReferenceUsage(usage: { nodeId: string; graphPath: readonly string[] }) {
    if (JSON.stringify(usage.graphPath) !== JSON.stringify(safePath)) navigateGraph([...usage.graphPath]);
    setPendingNodeFocus({ nodeId: usage.nodeId, graphPath: [...usage.graphPath] });
  }
  // Apply focus after the target graph is on screen.
  useEffect(() => {
    if (!pendingNodeFocus || JSON.stringify(pendingNodeFocus.graphPath) !== JSON.stringify(safePath)) return;
    const { nodeId, panel } = pendingNodeFocus;
    setSelection(nodeId); setEdgeSelection(null); setNodeTab(panel ?? "config"); showTab("node");
    const frame = requestAnimationFrame(() => {
      locateNodeOnCanvas(nodeId);
      setPendingNodeFocus(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingNodeFocus, safePath]);
  function toggleTab(next: typeof tab) { setResourcePanelOpen(false); if (inspectorOpen && tab === next) setInspectorOpen(false); else { clearSelection(); showTab(next); } }
  function showTab(next: typeof tab) { setResourcePanelOpen(false); setTab(next); setInspectorOpen(true); if(narrow){setPaletteOpen(false);setHistoryOpen(false);} }
  function openResourcePanel() { setResourcePanelOpen(true); setInspectorOpen(false); }
  function toggleResourcePanel() { if (resourcePanelOpen) setResourcePanelOpen(false); else openResourcePanel(); }
  function openInsertion(edgeId?: string) {
    if (readOnly) return;
    setInsertionEdgeId(edgeId ?? null);
    setHistoryOpen(false);
    if (narrow) setInspectorOpen(false);
    setPaletteOpen(true);
  }
  function closePalette() { setPaletteOpen(false); setInsertionEdgeId(null); setHoveredEdgeId(null); }
  function togglePalette() { if (standalonePaletteOpen) closePalette(); else openInsertion(); }
  function setHistoryUrl(runId: string | null) {
    if (reference || snapshotRun) return;
    const url = new URL(window.location.href);
    if (runId) url.searchParams.set("run", runId); else url.searchParams.delete("run");
    window.history.replaceState(window.history.state, "", url);
  }
  function openHistoryList() {
    closePalette();
    setInspectorOpen(false);
    if (narrow) setResourcePanelOpen(false);
    setHistoryOpen(true);
    requestAnimationFrame(() => {
      const row = lastHistoryRow.current && editorRoot.current?.querySelector<HTMLElement>(`.wf-history-dock [data-run-id="${CSS.escape(lastHistoryRow.current)}"]`);
      if (row) row.focus();
      else editorRoot.current?.querySelector<HTMLElement>(".wf-history-dock h2")?.focus();
    });
  }
  function closeHistoryList() {
    setHistoryOpen(false);
    historyTrigger.current?.focus();
  }
  function openHistoryRun(record: WorkflowRunV2) {
    if (!executionView) historyReturn.current = { path: [...safePath], nodeId: selection, edgeId: edgeSelection, run: run ?? null };
    lastHistoryRow.current = record.runId;
    setResultPage("output");
    rootController.selectRun(record);
    setViewingRun(true);
    setHistoryOpen(false);
    setGraphPath([]);
    setSelection(null);
    setEdgeSelection(null);
    setSelectedSubgraphInvocation("");
    if (["success","cancelled","failed","continued"].includes(record.status)) showTab("run");
    else setInspectorOpen(false);
    if (record.status === "waiting") setCollapsedWaitingRun(record.runId);
    setHistoryUrl(record.runId);
  }
  function returnToCanvas() {
    initialRunLink.current = null;
    if (executionView) {
      const previous = historyReturn.current;
      historyReturn.current = null;
      if (previous?.run) rootController.selectRun(previous.run);
      else rootController.exitObservation();
      setGraphPath(previous?.path ?? []);
      setSelection(previous?.nodeId ?? null);
      setEdgeSelection(previous?.edgeId ?? null);
      setViewingRun(false);
      setHistoryUrl(null);
    }
    setHistoryOpen(false);
  }
  useEffect(() => {
    const requested = initialRunLink.current;
    if (!requested) return;
    let live = true;
    void workflowApiV2.run(requested).then(record => {
      if (!live || initialRunLink.current !== requested) return;
      if (record.workflowId !== initial.definition.workflowId) throw new Error("运行记录不属于此作品");
      initialRunLink.current = null;
      openHistoryRun(record);
    }).catch(() => {
      if (!live || initialRunLink.current !== requested) return;
      initialRunLink.current = null;
      setViewingRun(false);
      setHistoryUrl(null);
      openHistoryList();
      rootController.setError("无法打开此运行记录。记录可能已过期或无权访问。");
    });
    return () => { live = false; };
  }, [initial.definition.workflowId, reference]);
  function clearSelection() { setSelection(null);setEdgeSelection(null);setInspectorOpen(false); }
  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || referenceTarget || assistantPreviewOpen) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (historyOpen) closeHistoryList();
      else if (paletteOpen) closePalette();
      else if (inspectorOpen) setInspectorOpen(false);
      else if (waitingBubble && collapsedWaitingRun !== waitingBubble.runId) setCollapsedWaitingRun(waitingBubble.runId);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [paletteOpen, inspectorOpen, waitingBubble, collapsedWaitingRun, historyOpen, referenceTarget, assistantPreviewOpen]);
  function openExecution(nodeId: string, stepId: string) { setSelection(nodeId);setEdgeSelection(null);setSelectedStepId(stepId);setNodeTab("execution");showTab("node"); }
  async function prepareTransfer(mode:"export"|"import"|"configure",focusRef?:string){
    if(!localApi)return;
    try{
      if(pendingFields.length){controller.setError("请先完成当前字段的编辑。");return}
      if(mode==="export"){
        const frozen=executionView?inspection:null;
        if(executionView&&!frozen)throw Error("正在读取历史版本，请稍后重试。");
        const doc=frozen??{definition:rootController.definition,editor:rootController.editor};
        const pack = frozenRefs
          ? await localApi.packageSource(initial, true, { fixed: frozenRefs.fixed })
          : await localApi.packageSource(doc, true);
        setTransfer({mode,pack,version:!frozen&&rootController.dirty?"当前草稿":"版本 "+doc.definition.revision});
        return;
      }
      if(rootController.dirty&&!await rootController.saveDocument({silent:true}))return;
      if(mode==="import"){setTransfer({mode,open:onOpen});return}
      const pack=await localApi.packageSource(await localApi.get(currentDefinition.workflowId),false);
      setTransfer({mode,pack,focusRef,save:doc=>{rootController.acceptResourceRevision(doc);void rootController.refreshEnvironmentResources()},resources:openResourcePanel});
    }catch(err){controller.setError(err instanceof Error?err.message:"暂时无法打开，请重试。")}
  }
  const transferRestored=useRef(false);
  useEffect(()=>{
    if(!localApi||detached||readOnly||!resourcesReady||transferRestored.current)return;
    transferRestored.current=true;
    const prefix="ef-transfer:"+ownerId+":";
    try{
      if(sessionStorage.getItem(prefix+"start")===currentDefinition.workflowId){
        sessionStorage.removeItem(prefix+"start");
        setRunDialogOpen(true);
      }else if(resumeImport(ownerId))void prepareTransfer("import");
      else if(sessionStorage.getItem(prefix+currentDefinition.workflowId+"@"+currentDefinition.revision))void prepareTransfer("configure");
    }catch{/* session storage may be disabled */}
  },[resourcesReady,localApi,readOnly,detached,ownerId]);
  function exportDocument() { if(localApi){void prepareTransfer("export");return} const exported = (executionView ? inspection : null) ?? {definition:rootController.definition,editor:rootController.editor}; const blob = new Blob([JSON.stringify(exported,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const anchor=document.createElement("a");anchor.href=url;anchor.download=`${displayedDefinition.name}.json`;document.body.append(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);setExportNotice("已发起 JSON 文件下载，请查看浏览器下载列表。"); }
  useEffect(()=>{if(queuedDiagnostic&&JSON.stringify(queuedDiagnostic.graphPath??[])===JSON.stringify(safePath)){const item=queuedDiagnostic;setQueuedDiagnostic(null);locateDiagnostic({...item,graphPath:undefined});}},[queuedDiagnostic,JSON.stringify(safePath)]);
  function locateDiagnostic(item: WorkflowDiagnostic) {
    if(item.graphPath&&JSON.stringify(item.graphPath)!==JSON.stringify(safePath)){setQueuedDiagnostic(item);navigateGraph(item.graphPath);return;}
    const target = diagnosticTarget(item, definition);
    setNodeTab("config");setPanelReset(v=>({nodeId:target.nodeId??"",index:v.index+1}));
    setSelection(target.nodeId ?? null); setEdgeSelection(target.transitionId ?? null);
    if (target.panel !== "problems") showTab(target.panel === "environment" ? "environment" : target.panel === "input" ? "run" : target.panel === "state-field" ? "state" : target.panel);
    // Global Definition fields live in the right advanced panel; the State shortcut normally closes it.
    setInspectorOpen(true);
    if (narrow && target.panel !== "state-field") setPaletteOpen(false);
    if (target.panel === "input") { setInputFocusPointer(item.pointer ?? null); setInputFocusRequest(current => current + 1); return; }
    requestAnimationFrame(() => {
      const elements = [...(editorRoot.current?.querySelectorAll<HTMLElement>("[data-config-field]") ?? [])];
      const fields = target.panel === "environment" ? [editorRoot.current?.querySelector<HTMLElement>('[data-config-field="resources"]')]
        : target.fields.map(name => elements.find(element => element.dataset.configField === name));
      const enabled = "input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)";
      const candidates = fields.filter((field): field is HTMLElement => Boolean(field)).map(field => {
        const stateControl = target.panel === "state-field" && field.dataset.configField === `state/${target.stateField}`;
        const focus = stateControl ? target.control === "reducer" ? field.querySelector<HTMLElement>("select:not(:disabled)")
          : field.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)') ?? field.querySelector<HTMLElement>(".wf-form-body input:not(:disabled),.wf-form-body select:not(:disabled),.wf-form-body textarea:not(:disabled),.wf-form-body button:not(:disabled),.wf-schema-form>label textarea")
          : field.matches(`${enabled},[tabindex]`) ? field : field.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)') ?? field.querySelector<HTMLElement>(enabled);
        return { field, focus };
      });
      // An empty/disabled authorization group cannot be focused; continue to its editable JSON fallback.
      const located = candidates.find(candidate => candidate.focus);
      if (located?.focus) {
        const { field, focus } = located;
        const reveal = () => {
          let parent: HTMLElement | null = focus;
          while (parent) { if (parent.tagName === "DETAILS") parent.setAttribute("open", ""); parent = parent.parentElement; }
          field.classList.add("wf-located"); focus!.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }); focus!.focus({ preventScroll: true });
          window.setTimeout(() => field.classList.remove("wf-located"), 3000);
        };
        if (target.panel === "state-field" && field.dataset.configField !== `state/${target.stateField}`) { setInspectorOpen(true); if (narrow) setPaletteOpen(false); requestAnimationFrame(reveal); }
        else reveal();
      }
      if (target.nodeId) void graphRef.current?.fitView({ nodes: [{ id: target.nodeId }], minZoom: .9, maxZoom: 1, duration: 250 });
    });
  }
  function locateFailure() {
    if (!failureTarget || !controller.runSnapshot) return;
    if (browserWorkflow) {
      setViewingRun(true);
      if (JSON.stringify(failureTarget.graphPath) !== JSON.stringify(safePath)) {
        navigateGraph(failureTarget.graphPath, { context: "history", selectNodeId: failureTarget.nodeId });
      }
      setSelectedStepId(null);
      setPendingNodeFocus({ nodeId: failureTarget.nodeId, graphPath: failureTarget.graphPath, panel: "execution" });
      setBubblesOpen(true);
      return;
    }
    setSnapshotFocus(failureTarget.nodeId); setSnapshotPath(failureTarget.graphPath ?? []);
    if (executionView && inspection) {
      setViewingRun(true);
      if (failureTarget.graphPath.length) navigateGraph(failureTarget.graphPath, { context: "history" });
      setSelection(failureTarget.nodeId); setEdgeSelection(null); setNodeTab("execution"); showTab("node"); setBubblesOpen(true);
      return;
    }
    setSnapshot(inspection ?? controller.runSnapshot);
  }
  function locateStateField(field: string) {
    setSnapshot(null); setDialog(null); setViewingRun(false);
    if (rootController.observedRunId) rootController.exitObservation();
    setSelection(null); setEdgeSelection(null); setInspectorOpen(true); showTab("state");
    requestAnimationFrame(() => {
      const details = editorRoot.current?.querySelector<HTMLElement>(`[data-config-field="state/${field}"]`);
      if (!details) return;
      details.setAttribute("open", "");
      details.scrollIntoView({ block: "center", behavior: "instant" });
      details.querySelector<HTMLElement>(`select[aria-label="${field} 字段类型"]`)?.focus({ preventScroll: true });
    });
  }
  function applyFieldTypeFix(field: string, type: StateFieldType) {
    controller.editDefinition(current => {
      let next = withStateFieldSchema(current, field, { type, ...(type === "array" ? { items: { type: "object" } } : {}) });
      const value = current.state.initial[field];
      const matches = type === "string" ? typeof value === "string" : type === "number" ? typeof value === "number" : type === "boolean" ? typeof value === "boolean" : type === "array" ? Array.isArray(value) : value !== null && typeof value === "object" && !Array.isArray(value);
      if (!matches) next = withStateFieldInitial(next, field, stateFieldInitial(type));
      return next;
    }, `state-field-type-${field}`);
  }
  function fixWriteFieldType(field: string, type: StateFieldType) {
    applyFieldTypeFix(field, type);
    locateStateField(field);
  }
  function handleErrorAction(hint: ErrorActionHint) {
    // Error-card reruns prefill from this Run's launch-input snapshot, exactly like
    // the "使用相同输入重新运行" action in the Run panel.
    if (hint === "run") {
      if (caseKey) {
        if (!lockContext && !tools.pending) tools.rerunCase?.();
      } else requestRun(panelRun ?? undefined);
      return;
    }
    if (hint === "model-settings") {
      if (run?.error?.code === "MODEL_OUTPUT_TRUNCATED" && failureTarget) {
        if (executionView && inspection) navigateGraph(failureTarget.graphPath, { context: "history" });
        else if (JSON.stringify(failureTarget.graphPath) !== JSON.stringify(safePath)) navigateGraph(failureTarget.graphPath);
        setSelection(failureTarget.nodeId);
        setEdgeSelection(null);
        setNodeTab("config");
        showTab("node");
      } else {
        if (failureTarget?.nodeId) setSelection(failureTarget.nodeId);
        openResourceCenter("providers");
      }
      return;
    }
    if (hint === "tool-settings") { if (failureTarget?.nodeId) setSelection(failureTarget.nodeId); openToolSettings(); return; }
    if (hint === "fix-field-type") {
      const error = run?.error;
      const type = error?.actualType as StateFieldType | undefined;
      if (!error?.field || !type || !["string", "number", "boolean", "array", "object"].includes(type)) return;
      setSnapshot(null); setDialog(null); setViewingRun(false);
      if (rootController.observedRunId) rootController.exitObservation();
      fixWriteFieldType(error.field, type);
      return;
    }
    if (hint === "field" && run?.error?.field) { locateStateField(run.error.field); return; }
    if (failureTarget) locateFailure();
    else if (selection) { setNodeTab("config"); showTab("node"); }
  }
  function editFailedInput() {
    if (!failureTarget || !run || run.revision !== definition.revision || controller.definitionDirty) return;
    setSnapshot(null); setDialog(null); rootController.exitObservation(); setViewingRun(false);
    locateDiagnostic({ code: run.error?.code ?? "INVALID_NODE_INPUT", severity: "error", scope: "run", message: "", nodeId: failureTarget.nodeId, pointer: failureTarget.pointer });
  }
  function updateNode(updates: Partial<WorkflowNodeV2>) { if (!selectedNode || readOnly) return; controller.editDocument(current => {
      let changed = { ...selectedNode, ...updates };
      let nextDefinition = current.definition;
      if (selectedNode.type === "core.tool" && updates.config && String(updates.config.toolRef ?? "") !== String(selectedNode.config.toolRef ?? "")) {
        const result = applyToolOutputDefaults(nextDefinition, changed, controller.tools.find(tool => tool.ref === updates.config!.toolRef));
        nextDefinition = result.definition;
        changed = result.node;
      }
      const transitions = nextDefinition.transitions.filter(edge=>edge.from!==selectedNode.id || outlets(changed).includes(edge.outlet));
      return {definition:syncJoinPredecessors({...nextDefinition,nodes:nextDefinition.nodes.map(node=>node.id===selectedNode.id?changed:node)},transitions),editor:{...current.editor,edges:Object.fromEntries(Object.entries(current.editor.edges).filter(([id])=>transitions.some(edge=>edge.id===id)))}};
    }, `node-${selectedNode.id}-${Object.keys(updates).join()}`); }
  function updateNodeById(id: string, updates: Partial<WorkflowNodeV2>) {
    if (readOnly) return;
    controller.editDocument(current => ({ ...current, definition: { ...current.definition, nodes: current.definition.nodes.map(node => node.id === id ? { ...node, ...updates } : node) } }), `node-${id}-resource`);
  }
  function openModelForNode(id: string) {
    if (readOnly) return;
    setSelection(id); setEdgeSelection(null); setNodeTab("config"); showTab("node");
    const node = definition.nodes.find(item => item.id === id);
    if (node) createNodeResource("providers", node);
  }
  function openToolSettings() { openResourceCenter("apis"); }
  function refreshReferenceDocument(workflowId: string, revision: number) {
    if (frozenRefs) return;
    referenceStore.retry(referenceDocumentKey(workflowId, revision), loadReferenceDocument(workflowId, revision));
    setReferenceSummaryRefresh(value => value + 1);
  }
  function openReferenceTarget(node: WorkflowNodeV2) {
    const targetReference = workflowReferenceInNode(node);
    if (!targetReference) return;
    const caller = { workflowId: rootController.definition.workflowId, revision: rootController.definition.revision, nodeId: node.id, nodeLabel: node.label, graphPath: [...safePath] };
    setReferenceTarget({
      dialog: frozenRefs ? editorRoot.current?.closest("dialog") : undefined,
      workflowId: targetReference.workflowId,
      revision: targetReference.revision,
      environmentRef: targetReference.environmentRef,
      caller,
      ancestors: referenceChildAncestors({
        ancestors: reference?.ancestors,
        workflowId: rootController.definition.workflowId,
        workflowName: rootController.definition.name,
        revision: rootController.definition.revision,
        viaNodeLabel: node.label,
      }),
    });
  }
  function applyReferenceSelection(selection: ReferencePickerSelection) {
    if (readOnly || !referencePicker) return;
    if (referencePicker.mode === "edit" && referencePickerTarget?.workflowId === selection.workflowId && referencePickerTarget.revision !== selection.revision) {
      // A revision change is an upgrade, not a silent re-point. The picker only
      // chooses the exact candidate; the preview owns the explicit apply.
      setReferencePicker(null);
      setReferenceUpgrade({ nodeId: referencePicker.nodeId, initialRevision: selection.revision, environmentRef: selection.environmentRef });
      return;
    }
    referenceStore.remember(referenceDocumentKey(selection.workflowId, selection.revision), selection.document, selection.latestRevision);
    if (referencePicker.mode === "edit") {
      updateNodeById(referencePicker.nodeId, { config: workflowReferenceConfig(selection.workflowId, selection.revision, selection.environmentRef) });
      setReferencePicker(null);
      return;
    }
    const id = crypto.randomUUID();
    const node: WorkflowNodeV2 = {
      id,
      label: `调用 ${selection.name}`,
      type: "core.subgraph",
      typeVersion: 1,
      config: workflowReferenceConfig(selection.workflowId, selection.revision, selection.environmentRef),
      inputs: {},
      writes: {},
    };
    const { position, edgeId } = referencePicker;
    setReferencePicker(null);
    controller.editDocument(current => {
      if (edgeId) return insertOnEdge(current, node, edgeId);
      const point = position ?? additionPosition(current);
      return insertAuthoringNode(current, node, point.x, point.y, { defaultOutput: false });
    }, `reference-${id}`);
    setPaletteOpen(false);
    setSelection(id); setEdgeSelection(null); setNodeTab("config"); showTab("node");
    requestAnimationFrame(() => { void graphRef.current?.fitView({ nodes: [{ id }], minZoom: .9, maxZoom: 1, duration: 220 }); });
  }
  function applyReferenceUpgrade(selection: ReferenceUpgradeSelection) {
    if (readOnly || !referenceUpgrade) return;
    const node = definition.nodes.find(item => item.id === referenceUpgrade.nodeId);
    const current = node ? workflowReferenceInNode(node) : undefined;
    if (!node || !current || current.workflowId !== selection.workflowId) {
      setReferenceUpgrade(null);
      controller.setError("调用节点已变化，请重新打开升级预览后再应用。");
      return;
    }
    referenceStore.remember(referenceDocumentKey(selection.workflowId, selection.revision), selection.document, selection.latestRevision);
    updateNodeById(node.id, { config: workflowReferenceConfig(selection.workflowId, selection.revision, selection.environmentRef) });
    const issues = referenceMappingIssues(selection.document.definition, node.inputs, node.writes, { inputSchema: definition.inputSchema, stateSchema: definition.state.schema });
    setReferenceUpgrade(null);
    setReferenceSummaryRefresh(value => value + 1);
    setSelection(node.id); setEdgeSelection(null); setNodeTab("config"); showTab("node");
    const newer = selection.latestRevision > selection.revision ? ` 目标已有更新版本 ${selection.latestRevision}，本次仍只应用已预览的版本 ${selection.revision}。` : "";
    setReferenceNotice(issues.length
      ? `调用节点已进入版本 ${selection.revision} 的待修复草稿：${issues.length} 项映射保持原值，修复前不会保存或运行。${newer}`
      : `调用节点已固定到已预览的版本 ${selection.revision}；现有映射原值保留，保存时会由服务器重新校验。${newer}`);
  }
  function referenceBlockedMessage(action: "save" | "run") {
    if (referenceUnavailable) return `调用目标或固定版本无法读取，草稿已保留；请先修复或更换目标后再${action === "save" ? "保存" : "运行"}。`;
    if (referenceLoading) return `调用目标与固定版本还在读取，草稿已保留；读取完成后才能${action === "save" ? "保存" : "运行"}。`;
    return `调用工作流的接口映射尚未完成，草稿已保留；请先修复映射后再${action === "save" ? "保存" : "运行"}。`;
  }
  function blockReferenceMutation(action: "save" | "run") {
    if (!referenceSaveBlocked) return false;
    controller.setError(referenceBlockedMessage(action));
    const first = firstBlockingReferenceUsage(referenceValidation);
    if (first) locateReferenceUsage(first);
    return true;
  }
  function addNodeAt(type: string, position?: { x: number; y: number }, edgeId?: string) {
    if (readOnly) return;
    if (type === "core.subgraph") { closePalette(); setReferencePicker({ mode: "create", position, edgeId }); return; }
    const id = crypto.randomUUID();
    const node = authoringNodeTypes.some(item => item.type === type) ? createAuthoringNode(type,id) : createNodeV2(type,id);
    if (browserWorkflow && type === "core.function") node.config = { ...node.config, ...browserFunctionTemplate };
    controller.editDocument(current => {
      if (edgeId && insertionOutlet(type) && current.definition.transitions.some(item => item.id === edgeId)) return insertOnEdge(current, node, edgeId);
      const point = position ?? additionPosition(current);
      return insertAuthoringNode(current, node, point.x, point.y);
    });
    closePalette();
    setSelection(id); setEdgeSelection(null); setNodeTab("config"); showTab("node");
    requestAnimationFrame(() => revealNodeBesidePanel(id, true));
  }
  function addNode(type: string, edgeId?: string) { addNodeAt(type, undefined, edgeId); }
  async function applyStarterTemplate(template: WorkflowTemplateSummary) {
    if (readOnly) return;
    let source = template.definition;
    if (!source) {
      try { source = (await workflowApiV2.template(template.workflowId, "starter")).definition; }
      catch (reason) { setStarterError(workflowErrorMessage(reason)); return; }
    }
    const model = workflowApiV2 instanceof BrowserWorkflowApi ? await workflowApiV2.modelDefault() : undefined;
    const document = applyStartingTemplate(browserWorkflow ? bindBrowserWorkflowModel(source, model) : source, rootController.definition);
    navigateGraph([]);
    controller.editDocument(() => document);
    replaceRunInput({}, true);
    setPaletteOpen(false); setInspectorOpen(false); setStartCardsDismissed(true); setDialog(null);
    // Highlight the model node that still needs a connection; never cover the generated flow
    // with an auto-opened inspector. The user opens it deliberately after seeing the graph.
    const firstId = document.definition.nodes.find(node => node.type === "core.llm")?.id ?? document.definition.nodes.find(node => node.type !== "core.start" && node.type !== "core.end")?.id ?? null;
    setSelection(firstId); setSpotlightNodeId(firstId); setNodeTab("config"); setInspectorOpen(false);
    // Explicit user-created structure: one fitView is allowed here.
    requestAnimationFrame(() => requestAnimationFrame(() => { void graphRef.current?.fitView({ minZoom: .9, maxZoom: 1, duration: 250 }); }));
  }
  function deleteElements(nodeIds: string[], edgeIds: string[] = []) {
    if(readOnly)return;
    // The selected node/Inspector button will unmount. Keep shortcuts in this editor.
    editorRoot.current?.focus({ preventScroll: true });
    controller.editDocument(current => removeCanvasElements(current, nodeIds, edgeIds));
    setSelection(null); setEdgeSelection(null);
  }
  function deleteNode(id: string) { deleteElements([id]); }
  /** Copies configuration and bindings; connections stay with the original node. */
  function duplicateNode(id: string) {
    if (readOnly || !definition) return;
    const source = definition.nodes.find(node => node.id === id);
    if (!source) return;
    const copyId = crypto.randomUUID();
    const position = displayedEditor.nodes[id] ?? { x: 80, y: 160 };
    const copy: WorkflowNodeV2 = { ...source, id: copyId, label: `${source.label} 副本`, config: JSON.parse(JSON.stringify(source.config)) as Record<string, JsonValue>, inputs: { ...source.inputs }, writes: { ...source.writes } };
    controller.editDocument(current => ({ definition: { ...current.definition, nodes: [...current.definition.nodes, copy] }, editor: { ...current.editor, nodes: { ...current.editor.nodes, [copyId]: { x: position.x + 32, y: position.y + 32 } } } }), `duplicate-${id}`);
    setSelection(copyId); setEdgeSelection(null); showTab("node");
  }
  /**
   * Keep a selected node clear of the side inspector and bring new nodes into view.
   * Zoom and node positions stay untouched.
   */
  function revealNodeBesidePanel(id: string, newlyAdded = false) {
    const instance = graphRef.current;
    const root = editorRoot.current;
    if (!instance || !root) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const node = root.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
      const stage = root.querySelector<HTMLElement>(".wf-v2-graph-stage");
      if (!node || !stage) return;
      const nodeRect = node.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      const panelRect = root.querySelector<HTMLElement>(".wf-v2-inspector:not(.closed)")?.getBoundingClientRect();
      const gap = 20;
      const sidePanel = panelRect && panelRect.left >= stageRect.left + nodeRect.width + gap * 2;
      const rightLimit = (sidePanel ? panelRect.left : stageRect.right) - gap;
      const toolbarHeight = Number.parseFloat(root.style.getPropertyValue("--wf-floating-bottom")) || 0;
      const topLimit = stageRect.top + toolbarHeight + gap;
      const bottomToolbar = root.querySelector<HTMLElement>(".wf-canvas-tools-bottom")?.getBoundingClientRect();
      const bottomLimit = Math.min(stageRect.bottom, bottomToolbar?.top ?? stageRect.bottom) - gap;
      let dx = 0;
      let dy = 0;
      if ((sidePanel || newlyAdded) && nodeRect.right > rightLimit) dx = rightLimit - nodeRect.right;
      else if (newlyAdded && nodeRect.left < stageRect.left + gap) dx = stageRect.left + gap - nodeRect.left;
      if (newlyAdded && nodeRect.bottom > bottomLimit) dy = bottomLimit - nodeRect.bottom;
      else if (newlyAdded && nodeRect.top < topLimit) dy = topLimit - nodeRect.top;
      if (!dx && !dy) return;
      if (newlyAdded) panelViewport.current = null;
      const viewport = instance.getViewport();
      void instance.setViewport({ ...viewport, x: viewport.x + dx, y: viewport.y + dy }, { duration: 200 });
    }));
  }
  function revealKeyboardNode(event: FocusEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches(".react-flow__node:focus-visible")) return;
    const id = target.dataset.id;
    const instance = graphRef.current;
    if (!id || !instance) return;
    const node = target.getBoundingClientRect(), area = event.currentTarget.getBoundingClientRect();
    if (node.left >= area.left + 12 && node.right <= area.right - 12 && node.top >= area.top + 12 && node.bottom <= area.bottom - 12) return;
    // SDK focus panning accepts partially visible nodes; keyboard users need the full node.
    const zoom = instance.getViewport().zoom;
    void instance.fitView({ nodes: [{ id }], minZoom: zoom, maxZoom: zoom, duration: 150 });
  }
  function connect(connection: Connection, edgeId?: string) {
    if(readOnly)return;
    if (!connection.source || !connection.target || !connection.sourceHandle) { controller.setError("请选择完整的来源出口与目标入口。"); return; }
    const from = definition.nodes.find(node => node.id === connection.source);
    if(from?.type==="control.send"&&connection.sourceHandle==="item"){
      const target=definition.nodes.find(node=>node.id===connection.target);if(!target||target.id===from.id||["core.start","core.end"].includes(target.type)){controller.setError("请选择另一个执行节点作为逐项派发目标。");return;}
      controller.editDefinition(current=>({...current,nodes:current.nodes.map(node=>node.id===from.id?{...node,config:{...node.config,target:connection.target!}}:node)}));return;
    } const to = definition.nodes.find(node => node.id === connection.target);
    if (!from || !to || to.type === "core.start" || !outlets(from).includes(connection.sourceHandle)) { controller.setError("这个端口不能连接，请选择节点的输出与下游输入。"); return; }
    const existing = definition.transitions.find(edge => edge.from === from.id && edge.outlet === connection.sourceHandle && edge.id !== edgeId);
    const replacedId = existing && edgeId ? existing.id : undefined;
    const id = edgeId ?? existing?.id ?? crypto.randomUUID();
    controller.editDocument(current => ({ definition: syncJoinPredecessors(current.definition, [...current.definition.transitions.filter(edge => edge.id !== id && edge.id !== replacedId), { id, from: from.id, outlet: connection.sourceHandle!, to: to.id }]), editor: { ...current.editor, edges: { ...Object.fromEntries(Object.entries(current.editor.edges).filter(([otherId]) => otherId !== replacedId)), [id]: { routing: { version: 1, mode: "auto" } } } } })); setEdgeSelection(id);
  }
  function onNodesChange(changes: NodeChange<CanvasNode>[]) {
    for (const change of changes) {
      if (change.type === "dimensions" && change.dimensions) setMeasurements(current => ({ ...current, [change.id]: change.dimensions! }));
      if (!readOnly && change.type === "position" && change.position) controller.editEditor(current => ({ ...current, nodes: { ...current.nodes, [change.id]: change.position! } }), `drag-${change.id}`);
    }
    const selected = [...changes].reverse().find(change => change.type === "select" && change.selected);
    if (selected?.type === "select") { setSelection(selected.id); setEdgeSelection(null); showTab("node"); }
    else if (changes.some(change => change.type === "select" && change.id === selection && !change.selected)) setSelection(null);
  }
  function removeEdge(id: string) { deleteElements([], [id]); }
  function onEdgesChange(changes: EdgeChange[]) {
    const selected = [...changes].reverse().find(change => change.type === "select" && change.selected);
    if (selected?.type === "select") { setEdgeSelection(selected.id); setSelection(null); showTab("node"); }
    else if (changes.some(change => change.type === "select" && change.id === edgeSelection && !change.selected)) setEdgeSelection(null);
  }
  function setRouting(id: string, routing: WorkflowRouting, group?: string) { if(readOnly)return; controller.editEditor(current => ({ ...current, edges: { ...current.edges, [id]: { ...current.edges[id], routing } } }),group); }
  function setEdgeAnchor(id: string, end: "source" | "target", placement: WorkflowPortPlacement, group?: string) {
    if (readOnly) return;
    controller.editDocument(current => {
      if (!current.definition.transitions.some(edge => edge.id === id) && !sendTargetRelations(current.definition).some(edge => edge.id === id)) return current;
      const layout = current.editor.edges[id];
      const routing = { version: 1 as const, mode: "auto" as const, ...layout?.routing, [end]: placement };
      return { ...current, editor: { ...current.editor, edges: { ...current.editor.edges, [id]: { ...layout, routing } } } };
    }, group);
  }
  function displayedPortPlacement(edge: WorkflowTransitionV2, end: "source" | "target"): WorkflowPortPlacement {
    const ports = nodes.find(node => node.id === (end === "source" ? edge.from : edge.to))?.data;
    if (end === "target") return ports?.targets?.find(target => target.id === edge.id)?.placement ?? { side: "left", offset: 0.5 };
    const outlets = ports?.outlets ?? [edge.outlet];
    return ports?.sources?.[edge.outlet] ?? { side: "right", offset: (outlets.indexOf(edge.outlet) + 1) / (outlets.length + 1) };
  }
  function locateInputError() { setRunDialogOpen(true); showTab("run"); setInputFocusPointer(null); setInputFocusRequest(current => current + 1); }
  function locatePendingEdit() {
    const id = pendingFields[0]; const draft = drafts.current.get(id); if (!draft) return;
    if (draft.ownerNodeId) { setSelection(draft.ownerNodeId); setEdgeSelection(null); showTab("node"); }
    else { showTab("state"); if (!draft.ownerStateField) { setInspectorOpen(true); if (narrow) setPaletteOpen(false); } }
    requestAnimationFrame(() => {
      const field = [...(editorRoot.current?.querySelectorAll<HTMLElement>("[data-draft-id]") ?? [])].find(element => element.dataset.draftId === id);
      if (!field) return;
      let parent = field.parentElement;
      while (parent) { if (parent.tagName === "DETAILS") parent.setAttribute("open", ""); parent = parent.parentElement; }
      field.scrollIntoView({ block: "center" }); (field.querySelector<HTMLElement>('[aria-invalid="true"]') ?? field.querySelector<HTMLElement>("textarea,input,select") ?? field).focus();
    });
  }
  function blockPending(action: "save" | "run" | "validate") { setPendingAction(action); controller.setError(""); locatePendingEdit(); }
  const terminal = Boolean(run && ["success","failed","cancelled","continued"].includes(run.status));
  const running = Boolean(run && !terminal);
  const lockContext = running || rootController.busy || rootController.awaitingRunRecord || rootController.submitUnknown || readOnly;
  const retained = !run && !executionView && !tools.pending && !controller.runPreparationFailure && !controller.awaitingRunRecord && !controller.submitUnknown ? tools.assessment : undefined;
  const assessment = retained || (run && run.runId === savedRunId && !executionView ? tools.assessment : undefined);
  const saved = assessment?.snapshot;
  const record = run ?? (saved && savedResultView(saved));
  const resultSnapshot = rootController.runSnapshot ?? saved?.document;
  const finalResult = useMemo(() => {
    if (!record) return null;
    const value = record.output;
    const presentation = resultSnapshot?.editor.resultPresentation;
    const emptyObject = value && typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length;
    const legacyStepAnswer = !presentation && record.status === "success" && (value === undefined || emptyObject)
      ? [...(saved?.steps ?? rootController.steps)].reverse().map(step => readableAnswer(step.output)).find(Boolean)
      : undefined;
    return presentRunResult({
      value,
      status: record.status,
      statusText: statusLabel[record.status] ?? record.status,
      presentation,
      schema: resultSnapshot?.definition.outputSchema,
      legacyStepAnswer,
    });
  }, [record, resultSnapshot, rootController.steps, saved]);
  const resultLoading = run?.status === "success" && !resultSnapshot && !rootController.runSnapshotError;
  const outputReference = run?.outputRef && (run.output === undefined || run.outputRef !== `run:${run.runId}:output`)
    ? run.outputRef : undefined;

  useEffect(()=>{
    if(!copyFeedback)return;
    const timer=window.setTimeout(()=>setCopyFeedback(null),2400);
    return ()=>window.clearTimeout(timer);
  },[copyFeedback]);
  async function copyReadableResult() {
    if (!record || !finalResult || resultLoading) return;
    const runId = record.runId;
    try {
      await navigator.clipboard.writeText(finalResult.text);
      setCopyFeedback({ runId, failed: false, message: "已复制可读结果。" });
    } catch {
      setCopyFeedback({ runId, failed: true, message: "浏览器未允许复制。请允许剪贴板访问，或选中结果手动复制。" });
    }
  }
  function localPreflight(input: JsonValue = rootController.input) {
    return runPreflight({ definition: rootController.definition, input, environment: activeEnvironment, tools: controller.tools, operations, variableValues: activeVariableValues });
  }
  function reportBlockingIssues(issues: readonly RunPreflightIssue[]) {
    const blocking = issues.filter(issue => issue.tab !== "run");
    setRunBlockedIssues(blocking);
  }
  function blockedMcp(issue: RunPreflightIssue) {
    if (!browserWorkflow || !issue.nodeId || issue.id !== "tool:"+issue.nodeId+":unavailable") return;
    const ref = rootController.definition.nodes.find(n => n.id === issue.nodeId)?.config.toolRef;
    return controller.tools.find(t => t.ref === ref && t.adapter === "mcp" && t.available === false && t.ref.startsWith("browser:"));
  }
  function locatePreflightIssue(issue: RunPreflightIssue) {
    setPreflightIssues([]);
    // Startup input lives in the same dialog; keep it open and focus the exact field.
    if (issue.tab === "run") { setInputFocusPointer(issue.pointer ?? null); setInputFocusRequest(current => current + 1); return; }
    setRunDialogOpen(false); setDialog(null);
    const connection = blockedMcp(issue);
    if (connection) { editToolResource(connection); return; }
    if (issue.nodeId) { setSelection(issue.nodeId); setEdgeSelection(null); }
    if (issue.tab === "state") { showTab("state"); setSelection(null); return; }
    if (issue.tab === "environment") { setSelection(issue.nodeId ?? null); showTab("environment"); return; }
    showTab("node"); setNodeTab("config");
  }
  function startRunFromDialog() {
    if (controller.busy || readOnly) return;
    if (blockReferenceMutation("run")) return;
    if (!resourcesReady) { controller.setError(resourcesBlockedMessage); return; }
    const issues = localPreflight();
    if (issues.length) { reportBlockingIssues(issues); setPreflightIssues(issues.filter(item => item.tab !== "run")); controller.setError(""); return; }
    setRunBlockedIssues([]); setPreflightIssues([]); setRunDialogOpen(false); setDialog(null); setViewingRun(false); setHistoryOpen(false); setReusedRunRevision(null);
    if (tab === 'run') setInspectorOpen(false);
    void controller.startRun(controller.dirty,runPlan?.signature);
  }
  /** Reuses the safe fields of a Run input snapshot; omitted fields stay visible in the dialog. */
  function applyRunInputReuse(target: WorkflowRunV2): JsonValue | undefined {
    const reuse = reusableRunInput(target);
    if (!reuse.available) return undefined;
    replaceRunInput(reuse.input);
    setInputReuseOmissions(reuse.omissions);
    setReusedRunRevision(target.revision);
    if (!reuse.complete) controller.setError("已复用安全字段；敏感或缺失字段需要重新填写。");
    return reuse.input;
  }
  useEffect(()=>{if(!rootController.dirty)practice?.onSaved()},[rootController.definition.revision,rootController.dirty])
  const requestedCase=useRef(""),finishedCase=useRef("")
  useEffect(()=>{practice?.onDirty(rootController.dirty||pendingFields.length>0)},[rootController.dirty,pendingFields.length])
  useEffect(()=>{
    const next=practice?.request
    if(!next||requestedCase.current===next||rootController.busy||rootController.awaitingRunRecord||!callerInputReadOnly)return
    if(!resourcesReady){
      if(executionBlocked||controller.toolsError||controller.environmentError)practice.onError(resourcesBlockedMessage)
      return
    }
    if(JSON.stringify(rootController.input)!==callerInputKey)return
    if(readOnly){
      if(executionView){setViewingRun(false);setSnapshot(null);rootController.exitObservation();return}
      practice.onError("请先返回主工作流再试。");return
    }
    requestedCase.current=next
    requestRun()
  },[practice?.request,resourcesReady,rootController.busy,rootController.awaitingRunRecord,rootController.input,callerInputKey,readOnly,controller.toolsError,controller.environmentError])
  useEffect(()=>{
    const item=rootController.run
    if (!practice || rootController.runOrigin !== "current" || !item || finishedCase.current === item.runId ||
        !caseKey || item.launchContext?.caseId !== caseKey || !sameWorkflowLaunch(item.launchContext, launchContext)) return
    if(["success","failed","cancelled"].includes(item.status)){
      finishedCase.current=item.runId
      practice.onFinish(item.runId,item.status)
    }
  },[rootController.run?.runId,rootController.run?.status,rootController.runOrigin])
  useEffect(()=>{
    if(practice?.request&&requestedCase.current===practice.request&&rootController.error&&!rootController.busy)practice.onError(rootController.error)
  },[rootController.error,rootController.busy])
  function runNow(input: JsonValue = rootController.input) {
    if (readOnly) return;
    if (blockReferenceMutation("run")) return;
    if (!resourcesReady) { controller.setError(resourcesBlockedMessage); return; }
    const issues = localPreflight(input);
    if (issues.length) {
      reportBlockingIssues(issues);
      if (callerInputReadOnly) { controller.setError(`未启动运行：${issues.map(issue => issue.summary ?? issue.title).join("；")}`); return; }
      setPreflightIssues(issues.filter(item => item.tab !== "run")); setRunDialogOpen(true); controller.setError(""); return;
    }
    setRunBlockedIssues([]); setPreflightIssues([]); setRunDialogOpen(false); setDialog(null); setViewingRun(false); setHistoryOpen(false); setReusedRunRevision(null);
    if (tab === 'run') setInspectorOpen(false);
    void controller.startRun(controller.dirty);
  }
  function replayOriginal() {
    if (readOnly || !run || !run.inputReuse?.complete || run.revision === definition.revision) return;
    const target = run;
    setPendingConfirm({ title: "新建一次运行？", message: `使用修订 ${target.revision} 和脱敏快照中的输入创建新运行？外部写工具可能再次执行。`, confirmLabel: "新建运行", danger: true, onConfirm: () => void replayOriginalWith(target) });
  }
  async function replayOriginalWith(target: WorkflowRunV2) {
    const input = reusableRunInput(target).input;
    await controller.operation(async () => {
      const created = await workflowApiV2.createRun(target.workflowId, target.revision, input, target.environmentRef, crypto.randomUUID(), target.launchContext ?? undefined);
      if (created.historyExpired) { controller.setError("请求已执行，但运行历史已清理；没有自动重试。"); return; }
      controller.selectRun(await workflowApiV2.run(created.runId));
      setViewingRun(true); showTab("run"); setHistoryOpen(false);
    });
  }
  /** `reuse` is set by the error card and history rerun actions to prefill this Run's input. */
  function requestRun(reuse?: WorkflowRunV2) {
    if(localApi&&blockedCount&&!readOnly){openSetup(true);return}
    if(localApi&&pendingCount&&!readOnly){void prepareTransfer("configure");return}
    setViewingRun(false);
    if (blockReferenceMutation("run")) return;
    if (!resourcesReady) { controller.setError(resourcesBlockedMessage); return; }
    const retired = rootController.definition.nodes.find(node => isRetiredNode(node));
    if(retired){controller.rejectRunPreparation(`此流程包含旧版本节点「${retired.label}」，请删除后重新添加。`);setSelection(retired.id);showTab("node");return;}
    if (controller.submitUnknown) { showTab("run"); controller.setError("上次提交状态待确认，请先确认原请求，避免重复执行。"); return; }
    if (pendingFields.length) { controller.rejectRunPreparation("未启动运行：请先完成当前配置编辑。"); blockPending("run"); return; }
    if (callerInputReadOnly) {
      if (controller.inputInvalid) { controller.rejectRunPreparation("调用方启动输入不符合当前图的启动输入要求。"); showTab("run"); return; }
      setReusedRunRevision(null); setInputReuseOmissions([]);
      runNow(); return;
    }
    const reusedInput = reuse ? applyRunInputReuse(reuse) : undefined;
    if (reusedInput === undefined) { setReusedRunRevision(null); setInputReuseOmissions([]); }
    const schema = rootController.definition.inputSchema;
    const fields = Object.keys(schema.properties ?? {}).length;
    const emptyValid = validateSchemaValue(schema, {}).valid;
    const issues = localPreflight(reusedInput);
    if (!runNotice && !reuse && !fields && emptyValid && !controller.inputInvalid && !issues.length) { runNow(reusedInput); return; }
    reportBlockingIssues(issues);
    setPreflightIssues(issues.filter(item => item.tab !== "run")); setRunDialogOpen(true);
  }
  async function openVersions() { navigateGraph([]); setSnapshotFocus(null); setDialog("versions"); await controller.operation(async () => setRevisions((await workflowApiV2.revisions(rootController.definition.workflowId)).items)); }
  async function restore() { if (!snapshot) return; const candidate = { definition: { ...snapshot.definition, revision: rootController.definition.revision }, editor: { ...snapshot.editor, editorRevision: rootController.editor.editorRevision, definitionRevision: rootController.definition.revision, edges: Object.fromEntries(snapshot.definition.transitions.map(edge => [edge.id, { ...snapshot.editor.edges[edge.id], routing: snapshot.editor.edges[edge.id]?.routing ?? {version:1,mode:"auto" as const} }])) } }; const saved = await controller.restoreDocument(candidate); if (saved) { setSnapshot(null); setDialog(null); } }
  const { data: extensionCatalog, refresh: refreshExtensions } = useExtensions(environment?.environmentRef);
  const resourceUpdates = useMemo(() => extensionCatalog ? referencedResourceUpdates({ definition: rootController.definition, connections: extensionCatalog.connections, tools: controller.tools }) : [], [extensionCatalog, rootController.definition, controller.tools]);
  const currentRunId = snapshotRun?.runId ?? controller.observedRunId ?? controller.history[0]?.runId ?? null;
  const usesSessionFeatures = rootController.definition.nodes.some(node => node.type === "core.memory" || node.type === "core.subgraph" || Boolean(node.config.authoring))
    || Boolean(rootController.definition.policy.authoring)
    || Boolean(run && (run.operation === "next" || run.operation === "branch"));
  // The legacy session workspace uses POST p5 even for its reads. Retain the
  // authorized Run, thread and subgraph history on their GET paths.
  const showSessionTools = usesSessionFeatures || Boolean(controller.currentThread) || run?.status === "waiting";
  const hasSubgraphHistory = subgraphInvocations(controller.steps).length > 0 && (!executionView || Boolean(inspection));
  const currentRunRecord = controller.history.find(record => record.runId === currentRunId) ?? null;
  // The data panel shows the selected run, or the newest record before any run is opened.
  const panelRun = run ?? currentRunRecord ?? rootController.history[0] ?? null;
  const runSamples = useMemo<Record<string, JsonValue>>(() => {
    const samples: Record<string, JsonValue> = {};
    for (const step of controller.steps) {
      const node = definition.nodes.find(candidate => candidate.id === step.nodeId);
      if (!node) continue;
      for (const [field, pointer] of Object.entries(node.writes ?? {})) {
        if (typeof pointer !== "string" || field in samples) continue;
        const value = readOutputPointer(step.output, pointer);
        if (value !== undefined) samples[field] = value;
      }
    }
    return samples;
  }, [controller.steps, definition.nodes]);
  const selectedLastOutput = useMemo<JsonValue | undefined>(() => {
    if (!selectedNode) return undefined;
    const step = [...controller.steps].reverse().find(candidate => candidate.nodeId === selectedNode.id && candidate.output !== undefined);
    return step?.output;
  }, [controller.steps, selectedNode]);
  const workbenchTestInput = useMemo<JsonValue>(() => {
    if (snapshotRun) return snapshotRun.input;
    if (browserWorkflow && run) return reusableRunInput(run).input;
    if (run?.inputReuse?.fields?.length) return run.inputReuse.fields.reduce<JsonValue>((value, field) => putValue(value, field.pointer, field.value), {});
    const fromSteps: Record<string, JsonValue> = {};
    for (const node of rootController.definition.nodes) {
      for (const [parameter, binding] of Object.entries(node.inputs)) {
        if (binding.source !== "input" || typeof binding.pointer !== "string") continue;
        const step = [...controller.steps].reverse().find(candidate => candidate.nodeId === node.id && candidate.input && typeof candidate.input === "object" && !Array.isArray(candidate.input));
        const value = step && typeof step.input === "object" && !Array.isArray(step.input) ? (step.input as Record<string, JsonValue>)[parameter] : undefined;
        if (value !== undefined) fromSteps[binding.pointer.replace(/^\//, "").replace(/~1/g, "/").replace(/~0/g, "~")] = value;
      }
    }
    if (Object.keys(fromSteps).length) return fromSteps;
    const state = run?.finalState;
    const properties = rootController.definition.inputSchema.properties;
    if (state && typeof state === "object" && !Array.isArray(state) && properties && typeof properties === "object" && !Array.isArray(properties)) {
      const derived = Object.fromEntries(Object.keys(properties).filter(name => Object.prototype.hasOwnProperty.call(state, name)).map(name => [name, (state as Record<string, JsonValue>)[name]]));
      if (Object.keys(derived).length) return derived;
    }
    return controller.input;
  }, [snapshotRun, run, controller.input, controller.steps, rootController.definition]);
  function openResourceCenter(section: ResourceSection, intent?: { kind: "create"; section: ResourceSection; onCreated: (ref: string, version: number, content?: Record<string, JsonValue>) => void }) {
    setResourceNotice("");
    setResourceCenter({ open: true, initialSection: section, ...(intent ? { intent } : {}) });
  }
  function openResourceEditor(target: ResourceEditorTarget, onSaved?: (ref: string, version: number, content?: Record<string, JsonValue>) => void) { setResourcePanelOpen(false); setResourceEditor({ target, onSaved }); }
  function applyToolOutputDefaults(graph: WorkflowDefinitionV2, node: WorkflowNodeV2, tool?: WorkflowTool) {
    const primary = primaryToolOutput(tool);
    const entries = Object.entries(node.writes);
    const placeholder = entries.length === 1 && /^result(?:_\d+)?$/.test(entries[0][0]) && entries[0][1] === "/result";
    if (entries.length > 0 && (!placeholder || stateFieldConsumers(graph).has(entries[0][0]))) return { definition: graph, node };
    if (!primary) {
      if (!placeholder || !tool?.ref.startsWith("browser:")) return { definition: graph, node };
      const properties = graph.state.schema.properties as Record<string, JsonSchema> | undefined;
      const field = entries[0][0];
      const title = typeof properties?.[field]?.title === "string" ? properties[field].title : "工具结果";
      return { definition: { ...graph, state: { ...graph.state, schema: {
        ...graph.state.schema, properties: { ...properties, [field]: { title } },
      } } }, node };
    }
    const next = withDefaultNodeOutput(graph, { ...node, writes: {} }, tool);
    return { ...next, definition: placeholder ? pruneOrphanStateFields(
      { ...next.definition, nodes: next.definition.nodes.map(item => item.id === node.id ? next.node : item) },
      [entries[0][0]],
    ) : next.definition };
  }
  function createNodeResource(section: ResourceSection, source: WorkflowNodeV2, parameter?: { name: string; schema: JsonSchema }) {
    if (readOnly) return;
    const path = [...safePath];
    const environmentRef = controller.environmentRef;
    let attached = false;
    function apply(patch: (current: WorkflowNodeV2, graph: WorkflowDefinitionV2) => { definition: WorkflowDefinitionV2; node: WorkflowNodeV2 }) {
      if (attached) return;
      rootController.editDefinition(root => {
        const current = nodeAtGraphPath(root, path, source.id);
        if (!current || current.type !== source.type) return root;
        const graph = graphAtPath(root, path);
        const next = patch(current, graph);
        attached = true;
        return replaceGraph(root, path, { ...next.definition, nodes: next.definition.nodes.map(item => item.id === current.id ? next.node : item) });
      });
      if (attached) {
        setResourceCenter(null);
        setToolChoice(null);
        setSelection(source.id);
        setEdgeSelection(null);
        setNodeTab("config");
        showTab("node");
      } else setResourceNotice("资源已保存。原节点已更改，请回到画布选择需要绑定的步骤。");
    }
    openResourceCenter(section, { kind: "create", section, onCreated: (ref, version, content) => {
      if (section === "providers") {
        const models = Array.isArray(content?.modelRefs) ? content.modelRefs.filter((item): item is string => typeof item === "string") : [];
        apply((node, graph) => ({ definition: graph, node: { ...node, config: { ...node.config, providerRef: browserWorkflow?ref:`p4:${ownerId}:${ref}:${version}`, modelRef: models[0] ?? "" } } }));
      } else if (section === "functions") {
        if (content?.purpose && content.purpose !== "node") { setResourceNotice("函数已发布。此节点需要用途为「节点」的函数。"); return; }
        apply((node, graph) => ({
          definition: graph,
          node: { ...node, config: {
            implementation: "registered", functionRef: ref, functionVersion: version,
            ...(node.config.authoring ? { authoring: node.config.authoring } : {}),
            ...(content?.inputSchema ? { inputSchema: content.inputSchema } : {}),
            ...(content?.outputSchema ? { outputSchema: content.outputSchema } : {}),
          }, writes: Object.fromEntries(Object.entries(node.writes).map(([field, pointer]) => [
            field, /^result(?:_\d+)?$/.test(field) && pointer === "/result" ? "" : pointer,
          ])) },
        }));
      } else if (section === "variables" && parameter) {
        if (bindingOptionReason(parameter.schema, { type: typeof content?.value })) { setResourceNotice("变量已保存，类型与此参数不匹配。请选择兼容变量。"); return; }
        const pointer = "/" + ref.replace(/~/g, "~0").split("/").join("~1");
        apply((node, graph) => ({ definition: graph, node: { ...node, inputs: { ...node.inputs, [parameter.name]: { source: "environment", pointer, onMissing: { mode: "error" } } } } }));
      } else if (section === "apis" || section === "mcp") {
        const previous = controller.tools.find(tool => tool.ref === source.config.toolRef);
        const useTool = (tool: WorkflowTool) => {
          if(source.type!=="core.tool"||source.config.toolRef){setResourceCenter(null);setToolChoice(null);setChanging({node:source,tool});return}
          apply((node, graph) => applyToolOutputDefaults(graph, {
          ...node,
          config: { ...node.config, toolRef: tool.ref, contractDigest: tool.contractDigest },
          inputs: reconcileToolInputs(previous?.inputSchema, tool.inputSchema, node.inputs).inputs,
        }, tool));}
        void Promise.all([workflowApiV2.tools(environmentRef), rootController.refreshEnvironmentResources()]).then(([{ items }]) => {
          const exact = browserWorkflow ? `browser:${ref}:${version}` : `p4:${ownerId}:${ref}:${version}`;
          const tools = items.filter(tool => tool.connectionRef === ref && tool.available !== false
            && (tool.ref === exact || tool.ref.startsWith(exact + ":")));
          if (tools.length === 1) useTool(tools[0]);
          else if (tools.length > 1) { setResourceCenter(null); setToolChoice({ tools, apply: useTool }); }
          else setResourceNotice("资源已保存，目录中暂未找到此版本的可用工具。刷新目录后可从节点重新选择。");
        }).catch(() => setResourceNotice("资源已保存，暂时无法读取工具目录。刷新目录后可从节点重新选择。"));
      }
    } });
  }
  const providerValue = useMemo(() => drafts.current, []);
  const flowProducers = useMemo(() => stateFieldProducers(displayedDefinition), [displayedDefinition]);
  const flowConsumers = useMemo(() => stateFieldConsumers(displayedDefinition), [displayedDefinition]);
  const flowNodeLabels = useMemo(() => Object.fromEntries(nodeLabelIndex(displayedDefinition)), [displayedDefinition]);
  const inputInitializedFields = useMemo(() => new Set(Object.entries(displayedDefinition.state.inputBindings).filter(([, binding]) => binding.source === "input").map(([field]) => field)), [displayedDefinition.state.inputBindings]);
  const environmentSchema = useMemo<JsonSchema>(() => ({ type: "object", properties: { ...Object.fromEntries(Object.entries(environment?.variables ?? {}).map(([key, value]) => [key, { type: typeof value }])), ...Object.fromEntries((variableConfiguration?.variables ?? []).map(variable => [variable.key, { type: typeof variable.value }])) } }), [environment, variableConfiguration]);
  function applyNodeWrites(writes: Record<string, string>) {
    if (!selectedNode || readOnly) return;
    controller.editDocument(current => {
      const currentNode = current.definition.nodes.find(node => node.id === selectedNode.id);
      if (!currentNode) return current;
      const removed = Object.keys(currentNode.writes).filter(field => !Object.prototype.hasOwnProperty.call(writes, field));
      let definition: WorkflowDefinitionV2 = { ...current.definition, nodes: current.definition.nodes.map(node => node.id === selectedNode.id ? { ...node, writes } : node) };
      definition = pruneOrphanStateFields(definition, removed);
      return { ...current, definition };
    }, `node-${selectedNode.id}-writes`);
  }
  function commitStateFieldInput(node: WorkflowNodeV2, paramName: string, field: string, type: StateFieldType) {
    if (readOnly) return;
    controller.editDocument(current => ({ ...current, definition: withStateFieldInput(current.definition, node.id, paramName, field, type) }), `node-${node.id}-state-input-${field}`);
  }
  function commitStateFieldOutput(node: WorkflowNodeV2, field: string, type: StateFieldType, pointer: string, replaceField?: string) {
    if (readOnly) return;
    controller.editDocument(current => {
      let next = withStateFieldWrite(current.definition, node.id, field, type, pointer);
      const removed: string[] = [];
      if (replaceField && replaceField !== field) {
        next = { ...next, nodes: next.nodes.map(item => item.id === node.id ? { ...item, writes: Object.fromEntries(Object.entries(item.writes).filter(([name]) => name !== replaceField)) } : item) };
        removed.push(replaceField);
      }
      return { ...current, definition: pruneOrphanStateFields(next, removed) };
    }, `node-${node.id}-state-output-${field}`);
  }
  function addOutputRows(node: WorkflowNodeV2, rows: readonly { field: string; type: StateFieldType; pointer: string }[]) {
    if (readOnly || !rows.length) return;
    controller.editDocument(current => {
      let next = current.definition;
      for (const row of rows) next = withStateFieldWrite(next, node.id, row.field, row.type, row.pointer);
      return { ...current, definition: next };
    }, `node-${node.id}-outputs-add`);
  }
  function addStructuredOutputField(node: WorkflowNodeV2, field: { name: string; type: "string" | "number" | "boolean" | "array" | "object"; description?: string }) {
    if (readOnly) return;
    controller.editDefinition(current => withModelStructuredField(current, node.id, field), `node-${node.id}-structured-${field.name}`);
  }
  function removeStructuredOutputField(node: WorkflowNodeV2, name: string) {
    if (readOnly) return;
    controller.editDefinition(current => removeModelStructuredField(current, node.id, name), `node-${node.id}-structured-remove-${name}`);
  }
  function renameStructuredOutputField(node: WorkflowNodeV2, from: string, to: string) {
    if (readOnly) return;
    controller.editDefinition(current => renameModelStructuredField(current, node.id, from, to), `node-${node.id}-structured-rename-${from}-${to}`);
  }
  function renameOutputWriteField(node: WorkflowNodeV2, from: string, to: string) {
    if (readOnly) return;
    controller.editDefinition(current => node.type === "core.llm"
      ? renameModelStructuredWriteField(current, node.id, from, to)
      : renameStateField(current, from, to), `state-field-rename-${from}-${to}`);
  }
  function editToolResource(tool: WorkflowTool | undefined) {
    if (!tool || readOnly) return;
    if (browserWorkflow && tool.ref.startsWith("browser:")) {
      setResourcePanelOpen(false);
      setResourceNotice("");
      setResourceCenter({open:true,initialSection:tool.adapter==="mcp"?"mcp":"apis",focusTool:tool.ref});
      return;
    }
    if (tool.connectionRef) openResourceEditor({ kind: "api", mode: "edit", ref: tool.connectionRef });
    else if (tool.apiCopy) openResourceEditor({ kind: "api", mode: "create", platformTool: tool });
  }
  function setOutputReducer(field: string, reducer: string) {
    if (readOnly) return;
    controller.editDefinition(current => withStateReducer(current, field, reducer), `state-reducer-${field}`);
  }
  function removeRouterOutlet(nodeId: string, outletId: string) {
    controller.editDocument(current => {
      const transitions = current.definition.transitions.filter(edge => edge.from !== nodeId || edge.outlet !== outletId);
      return { definition: syncJoinPredecessors({ ...current.definition, nodes: current.definition.nodes.map(node => node.id === nodeId ? { ...node, config: { ...node.config, cases: (node.config.cases as { id: string }[]).filter(item => item.id !== outletId).map((item, index) => ({ ...item, priority: index + 1 })) } } : node) }, transitions), editor: { ...current.editor, edges: Object.fromEntries(Object.entries(current.editor.edges).filter(([key]) => transitions.some(edge => edge.id === key))) } };
    });
  }
  function applyNodeParams(node: WorkflowNodeV2, inputs: Record<string, Binding>) {
    const next = withRenamedNodeParams(node, inputs);
    updateNode({ config: next.config, inputs: next.inputs });
  }
  function nodeOutputKeys(node: WorkflowNodeV2): string[] {
    if (node.type === "core.llm" && node.config.agent) return nodeOutputItems(node).map(item => item.key);
    if (node.type === "core.llm") return ["text", ...structuredOutputFields(node).map(field => field.name), "messages", "toolCalls"];
    if (node.type === "core.tool") { const tool = controller.tools.find(item => item.ref === node.config.toolRef); return nodeOutputItems(node, tool).map(item => item.key); }
    if (node.type === "core.tool_dispatch") return ["toolMessages"];
    if (node.type === "core.transform") return nodeOutputItems(node, undefined, operations?.[String(node.config.operationRef ?? "")]).map(item => item.key);
    if (node.type === "core.function") { const properties = (node.config.outputSchema as JsonSchema | undefined)?.properties; return properties && typeof properties === "object" && !Array.isArray(properties) ? Object.keys(properties) : ["value"]; }
    if (node.type === "core.memory") return ["value", "found", "version"];
    if (node.type === "core.progress") return ["message", "percent"];
    if (node.type === "core.subgraph") { const reference = workflowReferenceInNode(node); if (reference) { const state = referenceDocumentFor(node); return state?.status === "ready" ? referenceOutputFields(state.document.definition.outputSchema).map(field => field.name) : []; } return ["result"]; }
    return [];
  }
  function promptFields(node: WorkflowNodeV2) {
    if (node.type !== "core.llm") return [];
    const predecessors = new Map<string, string[]>();
    for (const edge of [...definition.transitions, ...sendTargetRelations(definition)]) {
      const input = predecessors.get(edge.to) ?? [];
      input.push(edge.from);
      predecessors.set(edge.to, input);
    }
    const upstream = new Set<string>([node.id]);
    const pending = [...(predecessors.get(node.id) ?? [])];
    while (pending.length) {
      const id = pending.pop()!;
      if (upstream.has(id)) continue;
      upstream.add(id);
      pending.push(...(predecessors.get(id) ?? []));
    }
    upstream.delete(node.id);
    const fields = definition.state.schema.properties as Record<string, JsonSchema> | undefined;
    return Object.entries(fields ?? {}).flatMap(([name, schema]) => {
      const owners = (flowProducers.get(name) ?? []).filter(id => {
        if (!upstream.has(id)) return false;
        const producer = definition.nodes.find(item => item.id === id);
        if (producer?.type !== "core.tool") return true;
        const tool = controller.tools.find(item => item.ref === producer.config.toolRef);
        return !toolOutputRemoved(tool, producer.writes[name] ?? "");
      });
      const origin = owners.length ? owners.map(id => flowNodeLabels[id] ?? id).join("、") : inputInitializedFields.has(name) ? "启动输入" : "";
      if (!origin) return [];
      return [{
        label: `${origin} › ${String(schema?.title ?? name)}`, raw:name,
        type:typeof schema.type==="string"?schema.type:undefined, description:typeof schema.description==="string"?schema.description:undefined,
        binding: { source: "state" as const, pointer: "/"+name.replace(/~/g, "~0").split("/").join("~1"), onMissing: { mode: "error" as const } },
      }];
    });
  }
  function nodeProcessing(node: WorkflowNodeV2, part: "resource" | "rules" = "rules") {
    if (node.type === "core.router") return <RouterFields node={node} inputSchema={definition.inputSchema}
      stateSchema={definition.state.schema} onChange={updateNode} onRemoveOutlet={id => removeRouterOutlet(node.id, id)}/>;
    if (authoringNodeTypes.some(item => item.type === node.type)) return <AuthoringProcessing
      environmentRef={environment?.environmentRef} node={node} graph={definition} onChange={updateNode} part={part}
      onCreateSendItem={(field, type) => controller.editDefinition(current => {
        const next = withStateField(current, field, type);
        return { ...next, nodes: next.nodes.map(item => item.id === node.id ? { ...item, config: { ...item.config, itemKey: field } } : item) };
      })}
      onEditFunction={(ref, version) => openResourceEditor({ kind: "function", mode: "edit", ref, version })}/>;
    const selectedTool = node.type==="core.tool" ? controller.tools.find(t=>t.ref===node.config.toolRef) : undefined;
    const imported=localApi&&hasPendingResource(node);
    const hint=resourceHints?.find(h=>h.node===node.id && h.index===undefined);
    if(part==="resource"&&node.type==="core.tool"&&imported&&!readOnly)return <div className="wf-resource-guide">
      <strong>{hint?.name??"连接原工作流需要的工具"}</strong>
      <span>{hint?.url?new URL(hint.url).hostname+" · ":""}{hint?.operation??"请核对原作者提供的服务信息"}</span>
      <small>{hint?.readOnly&&!hint.destructive?"只读 · ":""}{hint?.auth==="none"?"无需登录":"请确认授权方式"}</small>
      <button type="button" className="primary" onClick={()=>void prepareTransfer("configure",String(node.config.toolRef))}>连接{hint?" "+hint.name:"此服务"}</button>
      <button type="button" onClick={()=>setChanging({node})}>更换工具</button>
    </div>;
    return <>
      {part === "rules" && !readOnly && node.type === "core.tool_dispatch" && connectDispatch(definition,node.id) !== definition &&
        <button type="button" onClick={() => controller.editDocument(doc => ({...doc,definition:connectDispatch(doc.definition,node.id)}))}>连接上游模型的工具建议</button>}
      <ProcessingFields node={node} operations={operations} environment={activeEnvironment} tools={controller.tools}
        onChange={changes=>{
          if(node.type==="core.tool" && node.config.toolRef && changes.config?.toolRef && changes.config.toolRef!==node.config.toolRef){
            const target=controller.tools.find(t=>t.ref===changes.config?.toolRef);
            if(target){setChanging({node,tool:target});return}
          }
          if(node.type==="core.llm"&&changes.config&&node.config.attachmentCapability&&(node.config.providerRef!==changes.config.providerRef||node.config.modelRef!==changes.config.modelRef)){
            updateNode({...changes,config:{...changes.config,attachmentCapability:""}});return;
          }
          updateNode(changes)
        }} onAddModel={() => {if(imported)void prepareTransfer("configure",String(node.config.providerRef));else createNodeResource("providers",node)}} promptFields={promptFields(node)} part={part} hideHeading/>
      {part==="resource"&&node.type==="core.llm"&&!readOnly&&fileFields(definition.inputSchema).length>0&&<button type="button" onClick={()=>setChanging({node})}>更换处理方式</button>}
      {part === "resource" && node.type === "core.tool" && !readOnly ? <div className="wf-insertion-actions">
        {browserWorkflow && selectedTool?.ref.startsWith("browser:") && <button type="button" onClick={()=>editToolResource(selectedTool)}>编辑连接</button>}
        {node.config.toolRef?<button type="button" onClick={()=>setChanging({node})}>更换处理方式</button>:<>
        <button type="button" onClick={()=>setChanging({node,target:"model"})}>用多模态模型读取文件</button>
        <button type="button" onClick={() => createNodeResource("apis", node)}>新建 API</button>
        <button type="button" onClick={() => createNodeResource("mcp", node)}>连接 MCP 服务</button></>}
      </div> : null}
      {browserWorkflow&&part==="resource"&&selectedTool?.adapter==="http"&&<>
        <p className="wf-field-note">接口状态　{requiredConnections.find(c=>c.item.tools.some(t=>t.ref===node.config.toolRef))?.state??"待配置"}</p>
        {selectedTool.portable?.method!=="GET"&&<JsonSlotEditor key={node.id} node={node} disabled={readOnly} update={next=>updateNode({config:next.config,inputs:next.inputs})}/>}
      </>}
      {browserWorkflow && part==="resource" && selectedTool && <details className="wf-tool-options">
        <summary>请求与结果检查</summary>
        {selectedTool.adapter==="http" && selectedTool.portable?.method==="GET" && <label className="wf-v2-checkbox">
          <input type="checkbox" checked={node.config.keepEmptyQuery!==true} disabled={readOnly}
            onChange={e=>updateNode({config:{...node.config,keepEmptyQuery:!e.target.checked}})}/>
          可选参数为空时不发送
        </label>}
        <label>需要返回的字段（可选）<input placeholder="例如 results 或 data.items" disabled={readOnly} maxLength={120}
          value={String(node.config.expectedField??"")} onChange={e=>updateNode({config:{...node.config,expectedField:e.target.value}})}/></label>
        <small>字段缺失、文本为空或列表为空时，此步骤会报错。</small>
      </details>}
    </>;
  }
  function renameForkOutlet(node: WorkflowNodeV2, outlet: string, name: string) {
    if (readOnly || !Array.isArray(node.config.branches)) return false;
    if (node.config.branches.includes(name) || ["next", "failure", "has_calls", "item", "default"].includes(name)) {
      controller.setError("分支名称与现有出口重复，请使用其他名称。");
      return false;
    }
    controller.editDefinition(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id ? { ...item, config: {
        ...item.config, branches: (item.config.branches as string[]).map(branch => branch === outlet ? name : branch),
      } } : item),
      transitions: current.transitions.map(edge => edge.from === node.id && edge.outlet === outlet ? { ...edge, outlet: name } : edge),
    }));
    return true;
  }
  function nodeOutletsSection(node: WorkflowNodeV2) {
    return <div data-config-field="outlets" className="wf-nodepanel-outlets">
      {outlets(node).map(outlet => {
        const connected = definition.transitions.find(edge => edge.from === node.id && edge.outlet === outlet);
        const sendItem = node.type === "control.send" && outlet === "item";
        const label = node.type === "control.send" && outlet === "next" ? "同时继续（可选）" : visibleOutletLabel(node, outlet) || "下一步";
        const value = sendItem ? String(node.config.target ?? "") : connected?.to ?? "";
        const connectedTo = value ? definition.nodes.find(candidate => candidate.id === value) : undefined;
        return <label key={outlet}>
          <span>{label}{sendItem ? <small className="wf-required">＊必填</small> : null}</span>
          <select aria-required={sendItem || undefined} aria-invalid={sendItem && !value || undefined} aria-label={`出口 ${node.type === "control.send" ? label : outlet}`} disabled={readOnly} value={value} onChange={event => {
            if (event.target.value) connect({ source: node.id, target: event.target.value, sourceHandle: outlet, targetHandle: "input" }, connected?.id);
            else if (sendItem) updateNode({ config: { ...node.config, target: "" } });
            else if (connected) removeEdge(connected.id);
          }}>
            <option value="">未连接</option>
            {definition.nodes.filter(candidate => candidate.id !== node.id && candidate.type !== "core.start" && !(sendItem && candidate.type === "core.end")).map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
          </select>
          <small className={connectedTo ? "wf-outlet-connected" : "wf-outlet-unconnected"}>{connectedTo ? `已连接：${connectedTo.label}` : "未连接"}</small>
        </label>;
      })}
    </div>;
  }
  function nodeReducerFields(node: WorkflowNodeV2) {
    const writes = Object.keys(node.writes);
    const reducerOptions: Record<string, string> = { replace: "替换", append: "追加", messages: "合并消息", "edu.sum": "数值累计", "edu.max": "最大值", "edu.unique": "列表去重" };
    const needsMerge = writes.some(field => (flowProducers.get(field)?.length ?? 0) > 1 || definition.state.reducers[field]?.name !== undefined && definition.state.reducers[field]?.name !== "replace");
    return writes.length ? <details className="wf-write-reducers" open={needsMerge || undefined}><summary>输出写入方式</summary>{writes.map(field => {
        const current = definition.state.reducers[field]?.name ?? "replace";
        const custom = !Object.prototype.hasOwnProperty.call(reducerOptions, current);
        return <label key={field}>{field}<select aria-label={`${field} 更新方式`} value={current} onChange={event => setOutputReducer(field, event.target.value)}>{Object.entries(reducerOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}{custom ? <option value={current}>自定义</option> : null}</select></label>;
      })}<small>替换会覆盖旧值；追加会把新值加到列表末尾；合并消息按消息身份保留对话。写入方式作用于同一流程数据字段的所有节点。</small></details> : null;
  }
  function nodeAdvancedSection(node: WorkflowNodeV2) {
    return <fieldset className="wf-node-form" disabled={readOnly}>
      {node.type === "core.llm" ? <LlmAdvancedSettings node={node} onChange={updateNode}/> : null}
      <details><summary>节点参数</summary><JsonField ownerNodeId={node.id} fieldId={`${node.id}-config`} label="节点参数" value={node.config} onChange={value => updateNode({ config: value })}/></details>
      <details><summary>原始绑定与写入</summary><JsonField ownerNodeId={node.id} fieldId={`${node.id}-bindings`} label="输入绑定" value={node.inputs} onChange={inputs => updateNode({ inputs })}/><JsonField ownerNodeId={node.id} fieldId={`${node.id}-writes`} label="写入映射" value={node.writes} onChange={writes => updateNode({ writes })}/></details>
      <NodeRuntimeFields key={`${node.id}-runtime`} node={node} graph={definition} onChange={updateNode}/>
    </fieldset>;
  }
  function nodeProcessingDescription(node: WorkflowNodeV2) {
    if (node.type === "core.subgraph" && !graphInNode(node)) {
      const reference = workflowReferenceInNode(node);
      return reference ? `${referenceNameFor(node) ? `调用 ${referenceNameFor(node)}` : "调用工作流"} · 固定版本 ${reference.revision}` : "调用工作流";
    }
    if (node.type === "core.tool") {
      const tool = controller.tools.find(item => item.ref === node.config.toolRef);
      return `调用 ${tool?.name ?? "工具"}`;
    }
    if (node.type === "core.llm") {
      const provider = activeEnvironment?.providers.find(item => item.ref === node.config.providerRef);
      const model = String(node.config.modelRef || "模型");
      return `调用 ${provider?.name ? `${provider.name} · ` : ""}${model}${node.config.agent ? " 判断并按需执行已授权的工具" : " 生成回答"}`;
    }
    return processingDescription(node, operations?.[String(node.config.operationRef ?? "")]?.label);
  }
  function nodeSections(node: WorkflowNodeV2, surface: "inspector" | "workbench"): NodePanelSection[] {
    const onDropBinding = surface === "workbench" ? dropWorkbenchBinding : undefined;
    const sections: NodePanelSection[] = [];
    if (!readOnly && repairReturn?.consumer === node.id) {
      const origin = definition.nodes.find(item => item.id === repairReturn.producer);
      if (origin) sections.push({ id: "repair-return", title: "返回输出配置", content: <button type="button" onClick={() => {
        setSelection(origin.id);
        setRepairReturn(null);
      }}>返回「{origin.label}」</button> });
    }
    const tool = node.type === "core.tool" ? controller.tools.find(item => item.ref === node.config.toolRef) : undefined;
    const missingOutputs = Object.entries(node.writes).filter(([, pointer]) => toolOutputRemoved(tool, pointer));
    const stateProperties = (definition.state.schema.properties ?? {}) as Record<string, JsonSchema>;
    if (!readOnly && missingOutputs.length) sections.push({
      id: "tool-output-warning", title: "替换工具后需要修复的数据",
      content: <div role="alert">{missingOutputs.map(([field]) => {
        const consumers = definition.nodes.filter(item => flowConsumers.get(field)?.includes(item.id));
        const compatible = flattenOutputItems(nodeOutputItems(node, tool, operations?.[String(node.config.operationRef ?? "")])).filter(item => !item.displayOnly && !outputTypeMismatch(item.type, stateProperties[field]));
        return <div className="wf-field-note" key={field}><p>当前工具已不再返回「{field}」的数据。请更换输出来源，或重新绑定引用它的节点。</p>
          {compatible.length ? <label>替换输出
            <select aria-label={`替换「${field}」的输出来源`} value="" onChange={event => {
              if (event.target.value) applyNodeWrites({ ...node.writes, [field]: event.target.value });
            }}>
              <option value="">选择兼容输出</option>
              {compatible.map(item => <option key={item.pointer} value={item.pointer}>{item.key}</option>)}
            </select>
          </label> : null}
          {consumers.map(consumer => <button type="button" key={consumer.id} onClick={() => {
            setRepairReturn({ producer: node.id, consumer: consumer.id });
            setSelection(consumer.id); setEdgeSelection(null); setNodeTab("config");
            const parameter = Object.entries(consumer.inputs).find(([, value]) => value.source === "state" && pointerFieldName(value.pointer) === field)?.[0];
            requestAnimationFrame(() => {
              const isChoice = pointerFieldName(nodeAuthoring(consumer).interrupt?.presentation?.choices?.source) === field;
              const target = editorRoot.current?.querySelector<HTMLElement>(parameter
                ? `[data-config-field="inputs/${CSS.escape(parameter)}"] .wf-binding-trigger`
                : isChoice ? '[data-config-field="response/choices/source"] select' : '[data-config-field="节点配置"] .wf-nodepanel-title');
              target?.focus();
            });
          }}>修复「{consumer.label}」的引用</button>)}
        </div>;
      })}</div>,
    });
    const reference = workflowReferenceInNode(node);
    const referenceState = referenceDocumentFor(node);
    const referenceDocument = referenceState?.status === "ready" ? referenceState.document : undefined;
    const referenceMapping = reference && referenceDocument ? referenceMappingIssues(referenceDocument.definition, node.inputs, node.writes, { inputSchema: definition.inputSchema, stateSchema: definition.state.schema }) : [];
    if (reference) {
      const latestRevision = Math.max(referenceState?.status === "ready" ? referenceState.latestRevision ?? 0 : 0, referenceSummaryFor(node)?.currentRevision ?? 0);
      if (executionView) {
        sections.push({
          id: "reference",
          title: "调用目标",
          description: "本 Run 冻结引用 · 只读",
          content: <section aria-label="历史引用目标">
            <p>{reference.workflowId} · 固定版本 {reference.revision} · 环境 {reference.environmentRef}</p>
            <p className="wf-field-note">{referenceLoading ? "正在读取此 Run 的冻结目标快照…" : "此 Run 的冻结目标定义缺失，无法打开当时的只读画布；历史不会回退到目标当前最新版本。"}</p>
          </section>,
        });
      } else {
        sections.push({
          id: "reference",
          title: "调用目标",
          description: "固定版本引用 · 独立工作流",
          content: <WorkflowReferenceSummary
            frozenLabel={frozenRefs?.label}
            reference={reference}
            summary={referenceSummaryFor(node)}
            state={referenceState}
            environments={controller.environments}
            mappingIssues={referenceMapping}
            readOnly={readOnly}
            onChangeTarget={() => { if (!readOnly) { setPaletteOpen(false); setReferencePicker({ mode: "edit", nodeId: node.id }); } }}
            onOpenTarget={() => openReferenceTarget(node)}
            onUpgrade={() => { if (!readOnly) { setPaletteOpen(false); setReferenceUpgrade({ nodeId: node.id, initialRevision: latestRevision || undefined }); } }}
            onRetry={() => refreshReferenceDocument(reference.workflowId, reference.revision)}
            onRemoveInputs={names => { if (readOnly) return; const inputs = { ...node.inputs }; for (const name of names) delete inputs[name]; updateNodeById(node.id, { inputs }); }}
            onRemoveWrites={names => { if (readOnly) return; const writes = { ...node.writes }; for (const name of names) delete writes[name]; updateNodeById(node.id, { writes }); }}
          />,
        });
      }
    }
    if (node.type === "core.end") return [
    {
      id: "outputs",
      title: "输出与写入",
      description: "工作流返回给调用方的数据",
      content: <fieldset className="wf-node-form" disabled={readOnly}><GraphOutputFields definition={definition} onChange={controller.editDefinition}/></fieldset>,
    }, {
      id: "run-result",
      title: "运行结果",
      content: <ResultPresentationFields key={JSON.stringify(safePath)} definition={definition}
        presentation={editor.resultPresentation} readOnly={readOnly}
        onChange={resultPresentation => controller.editEditor(current => {
          const { resultPresentation: previous, ...rest } = current;
          if (resultPresentation) return { ...rest, resultPresentation };
          return previous ? rest : current;
        })}
        onCreateAnswer={stateField => controller.editDocument(current => ({
          editor: { ...current.editor, resultPresentation: { mode: "text", field: "answer" } },
          definition: {
            ...current.definition,
            outputSchema: {
              ...current.definition.outputSchema,
              properties: { ...(current.definition.outputSchema.properties as Record<string, JsonValue>), answer: { type: "string", title: "结论" } },
            },
            outputBindings: {
              ...current.definition.outputBindings,
              answer: { source: "state", pointer: "/" + stateField.replace(/~/g, "~0").split("/").join("~1"), onMissing: { mode: "error" } },
            },
          },
        }))}/>,
    }];
    const configForm = (content: React.ReactNode) => <fieldset className="wf-node-form" disabled={readOnly}>{content}</fieldset>;
    if (node.type === "core.confirm") {
      const confirmation = (part: "reads" | "rules" | "outputs") => configForm(<ConfirmationFields key={node.id + part} part={part}
        node={node} graph={definition} samples={runSamples} onChange={updateNode}/>);
      return [
        { id: "inputs", title: "读取输入", content: confirmation("reads") },
        { id: "processing", title: "执行规则", description: "用户填写后继续", content: confirmation("rules") },
        { id: "outputs", title: "输出与写入", content: confirmation("outputs") },
        { id: "outlets", title: "后续出口", content: nodeOutletsSection(node) },
      ];
    }
    const hasResource = ["core.llm", "core.tool", "core.transform", "core.function"].includes(node.type);
    if (hasResource) sections.push({ id: "resource", title: "执行资源", content: configForm(<>
      {nodeProcessing(node, "resource")}
      {!browserWorkflow && node.type === "core.function" && !readOnly ? <button type="button" onClick={() => createNodeResource("functions", node)}>新建函数并绑定</button> : null}
    </>) });
    const hasOwnReads = ["control.send", "control.join", "core.memory"].includes(node.type);
    if (node.type === "core.start") sections.push({ id: "inputs", title: "读取输入", content: configForm(<StartInputFields definition={definition} onChange={controller.editDefinition}/>) });
    if (node.type === "core.router") sections.push({ id: "inputs", title: "读取输入", content: <RouterReads node={node} inputSchema={definition.inputSchema} stateSchema={definition.state.schema}/> });
    if (hasOwnReads && node.type !== "core.memory") sections.push({ id: "inputs", title: "读取输入", content: configForm(<AuthoringProcessing part="reads" graph={definition} node={node} onChange={updateNode}/>) });
    const hasRules = ["core.llm", "core.router", "core.tool_dispatch", "core.function", "core.memory", "core.progress", "control.join", "control.send"].includes(node.type)
      && !(node.type === "core.function" && node.config.implementation === "registered");
    const operationInput = operations?.[String(node.config.operationRef ?? "")]?.inputSchema;
    const fixedOperationInputs = node.type === "core.transform" && operationInput?.additionalProperties === false;
    const flexibleApi = tool?.adapter==="http" && tool.inputSchema.additionalProperties===true && !Object.keys(tool.inputSchema.properties??{}).length;
    const usesSchemaInputs = fixedOperationInputs || (!flexibleApi&&["core.tool", "core.tool_dispatch", "core.memory"].includes(node.type)) || (node.type === "core.function" && Boolean(node.config.inputSchema));
    const tableInputs = !node.type.startsWith("control.") && !["core.start", "core.end", "core.router"].includes(node.type);
    const paramProducers = new Map(flowProducers);
    for (const sender of definition.nodes) {
      if (sender.type === "control.send" && sender.config.target === node.id && typeof sender.config.itemKey === "string") {
        paramProducers.set(sender.config.itemKey, [sender.id, ...(paramProducers.get(sender.config.itemKey) ?? [])]);
      }
    }
    if (tableInputs) {
      const legacyTool = node.type === "core.tool" && node.typeVersion < 2;
      const unresolved=node.type==="core.tool"&&(!tool||tool.available===false||node.config.contractDigest!==tool.contractDigest);
      const inputCount = flexibleApi||unresolved?Object.keys(node.inputs).length:reference ? (referenceDocument ? referenceInputFields(referenceDocument.definition.inputSchema).length : Object.keys(node.inputs).length) : node.type === "core.tool" || fixedOperationInputs ? toolParamRows(nodeParamSchema(node), node.inputs).length : Object.keys(node.inputs).length;
      sections.push({ id: "inputs", title: "读取输入", description: reference ? "从父流程接到目标工作流的启动输入" : "这个节点要用到的数据", count: inputCount, ...(reference ? {} : !usesSchemaInputs && !legacyTool && !readOnly ? { action: { label: "＋ 添加输入", onClick: () => applyNodeParams(node, addDeclaredParam(node.inputs).inputs) } } : {}), content: <>{node.type === "core.memory" ? configForm(<AuthoringProcessing part="reads" graph={definition} node={node} onChange={updateNode}/>) : null}
        {node.type==="core.llm"?configForm(<details className="wf-optional-inputs" open={!!(node.inputs.attachments || node.inputs.history || fileFields(definition.inputSchema).length)}>
          <summary>附件与对话历史（可选）</summary>
          <FilePanel key={node.id} node={node} schema={definition.inputSchema} update={updateNode}/>
          <LlmHistoryInput node={node} stateSchema={definition.state.schema} onChange={updateNode}/>
        </details>):null}
        {node.type === "core.function" ? configForm(<FunctionContractFields node={node} direction="input" onChange={updateNode}/>) : null}
        {unresolved?<div className="wf-resource-guide">{inputCount>0?<><strong>已保留 {inputCount} 项参数，连接后核对</strong>{Object.entries(node.inputs).map(([k,v])=><span key={k}>{k} ← {v.source==="literal"?"固定值":v.pointer}</span>)}</>:<span>选择工具后即可设置参数。</span>}</div>:<>
        {(node.type==="core.function"||node.type==="core.tool"&&!legacyTool)&&configForm(<FileMapping key={node.id} node={node} schema={definition.inputSchema} params={nodeParamSchema(node)??{}} adapter={tool?.adapter} update={updateNode}/>)}
        {legacyTool ? <p className="wf-field-note">此工具节点仍是旧版定义；请删除后重新添加。</p> : null}{reference && referenceState?.status === "loading" ? <p className="wf-field-note" role="status">正在读取目标接口；现有映射会保留。</p> : null}<NodeParamsTable mode={reference || usesSchemaInputs ? "schema" : "declared"} readOnly={readOnly || legacyTool} inputs={node.type === "core.llm" ? Object.fromEntries(Object.entries(node.inputs).filter(([name]) => name !== "history")) : node.inputs} onChangeInputs={inputs => applyNodeParams(node, inputs)} paramSchema={nodeParamSchema(node)} startInputSchema={definition.inputSchema} stateSchema={definition.state.schema} environmentSchema={environmentSchema} environmentVariables={activeVariableValues} producers={paramProducers} laterProducerFields={laterProducerFields(definition, node.id, flowProducers)} nodeLabels={flowNodeLabels} samples={runSamples} inputInitializedFields={inputInitializedFields} onCreateStateField={(field, type, paramName) => commitStateFieldInput(node, paramName, field, type)} onCreateVariable={(name, schema) => createNodeResource("variables", node, { name, schema })} showAdd={false} {...(reference ? { paramSourceLabel: "目标工作流" as const, showSourceAction: false, flagUnknownInputs: Boolean(referenceDocument), emptyLabel: referenceState?.status === "ready" ? "目标工作流没有输入参数。" : referenceState?.status === "error" ? "无法读取目标接口。" : "正在读取目标接口…" } : usesSchemaInputs && node.type === "core.function" ? { paramSourceLabel: "函数", showSourceAction: false, emptyLabel: "这个函数没有输入参数。" } : node.type === "core.tool" ? { tool, showSourceAction: !browserWorkflow, onEditTool: () => editToolResource(tool) } : {
          paramSourceLabel: node.type === "core.transform" ? "转换操作" : "节点",
          showSourceAction: false, emptyLabel: "此节点没有要绑定的参数。",
        })} {...(onDropBinding ? { onDropBinding } : {})}/></>}</> });
    }
    if (hasRules) sections.push({ id: "processing", title: "执行规则", description: nodeProcessingDescription(node), content: configForm(nodeProcessing(node)) });
    if (isRetiredNode(node)) sections.push({ id: "retired", title: "旧版本节点", content: <p role="alert" className="wf-field-note">此节点是旧版本，请删除后重新添加。旧版定义不再执行，也不会自动转换。</p> });
    const outputKeys = nodeOutputKeys(node);
    if (outputKeys.length || Object.keys(node.writes).length || node.type === "core.function") {
      // Both surfaces stay mounted. Only the active one may listen for outside clicks.
      const activeSurface = debugOpen ? "workbench" : "inspector";
      const addOpen = outputAddNode === node.id && surface === activeSurface;
      const structured = node.type === "core.llm" && !node.config.agent && structuredOutputFields(node).length > 0;
      const tool = node.type === "core.tool" ? controller.tools.find(item => item.ref === node.config.toolRef) : undefined;
      const outputNode = reference && referenceDocument ? { ...node, config: { ...node.config, graph: { outputSchema: referenceDocument.definition.outputSchema } as JsonValue } } : node;
      sections.push({
        id: "outputs",
        preview:Object.keys(node.writes).length?<OutputDestinations node={node} consumers={flowConsumers} labels={flowNodeLabels} focus={id=>{
          const nodeId=id===GRAPH_OUTPUT_NODE_ID?definition.nodes.find(n=>n.type==="core.end")?.id:id;
          if(nodeId)setPendingNodeFocus({nodeId,graphPath:safePath});
        }}/>:undefined,
        title: "输出与写入",
        description: reference ? "把目标工作流返回的字段写入父流程数据" : structured ? "结构化输出 · 模型按字段返回" : node.type === "core.llm" ? "文本输出 · 可添加结构化字段" : node.type === "core.progress" ? "运行记录会自动显示进度。需要在后续节点读取时，可添加输出映射。" : "把结果写入流程数据",
        count: Object.keys(node.writes).length,
        ...(!readOnly ? { action: { label: node.type === "core.llm" ? "＋ 添加结构化字段" : "＋ 添加输出", expanded: addOpen, onClick: () => setOutputAddNode(current => current === node.id ? null : node.id) } } : {}),
        content: <>{localApi&&node.type==="core.llm"&&<RowCheckFields node={node} update={config=>updateNode({config})} disabled={readOnly}/>}{node.type === "core.function" ? configForm(<FunctionContractFields node={node} direction="output" onChange={updateNode}/>) : null}<NodeOutputsTable
          operation={operations?.[String(node.config.operationRef ?? "")]}
          node={outputNode}
          writes={node.writes}
          onChangeWrites={applyNodeWrites}
          stateSchema={definition.state.schema}
          tool={tool}
          lastOutput={selectedLastOutput}
          consumers={flowConsumers}
          nodeLabels={flowNodeLabels}
          addOpen={addOpen}
          onCloseAdd={() => setOutputAddNode(null)}
          onCreateStateField={(field, type, pointer, replaceField) => commitStateFieldOutput(node, field, type, pointer, replaceField)}
          onAddOutputs={rows => addOutputRows(node, rows as { field: string; type: StateFieldType; pointer: string }[])}
          onAddStructuredField={field => addStructuredOutputField(node, field)}
          onRemoveStructuredField={name => removeStructuredOutputField(node, name)}
          onRenameStructuredField={(from, to) => renameStructuredOutputField(node, from, to)}
          onRenameWriteField={(from, to) => renameOutputWriteField(node, from, to)}
          producers={flowProducers}
          onChangeFieldType={applyFieldTypeFix}
          readOnly={readOnly}
        />{configForm(nodeReducerFields(node))}</>,
      });
    }
    if (outlets(node).length || node.type === "control.fork") sections.push({
      id: "outlets", title: "后续出口", defaultCollapsed:outlets(node).length===1&&definition.transitions.some(e=>e.from===node.id)&&!["control.fork","core.router","control.send","core.start"].includes(node.type),
      description:definition.nodes.find(n=>n.id===definition.transitions.find(e=>e.from===node.id)?.to)?.label, content: <>
        {node.type === "core.router" ? configForm(<RouterFields mode="outlets" node={node} inputSchema={definition.inputSchema}
          stateSchema={definition.state.schema} onChange={updateNode} onRemoveOutlet={id => removeRouterOutlet(node.id, id)}/>) : null}
        {node.type === "control.fork" ? configForm(<AuthoringProcessing part="outlets" graph={definition} node={node} onChange={updateNode} onRenameForkOutlet={(outlet, name) => renameForkOutlet(node, outlet, name)}/>) : null}
        {nodeOutletsSection(node)}
        {configForm(<NodeRuntimeFields part="outlets" graph={definition} node={node} onChange={updateNode}/>)}
      </>,
    });
    const advancedDescription = node.type === "core.llm" ? "温度 · 重试 · 超时" : "重试 · 超时 · 原始配置";
    sections.push({ id: "advanced", title: "高级", description: advancedDescription, defaultCollapsed: true, content: nodeAdvancedSection(node) });
    if(!readOnly&&node.type!=="core.start")sections.push({id:"test",title:"节点测试",content:<>
      <p className="wf-field-note">{"测试使用独立数据。调用模型和外部工具可能产生费用或真实写入。"}</p>{nodeFooter(node)}</>});
    return sections;
  }
  function toolInputSchema(node: WorkflowNodeV2): JsonSchema {
    if (node.type !== "core.tool") return { type: "object", properties: {} };
    return controller.tools.find(item => item.ref === node.config.toolRef)?.inputSchema ?? { type: "object", properties: {} };
  }
  function functionInputSchema(node: WorkflowNodeV2): JsonSchema {
    const declared = node.type === "core.function" ? node.config.inputSchema : undefined;
    return declared && typeof declared === "object" && !Array.isArray(declared) ? declared as JsonSchema : { type: "object", properties: {} };
  }
  /** Parameter definition structure for this node; never the workflow startup input structure. */
  function nodeParamSchema(node: WorkflowNodeV2): JsonSchema {
    if (node.type === "core.tool_dispatch") return { type: "object", properties: {
      toolCalls: { type: "array", title: "工具调用列表", items: { type: "object", properties: {
        id: { type: "string" }, name: { type: "string" }, arguments: { type: "object" },
      }, required: ["id", "name", "arguments"], additionalProperties: false } },
    }, required: ["toolCalls"], additionalProperties: false };
    if (node.type === "core.memory") return { type: "object", properties: node.config.operation === "put"
      ? { key: { type: "string", title: "覆盖默认键" }, value: { title: "记忆值" }, expectedVersion: { type: "integer", title: "期望的记忆版本" } }
      : { key: { type: "string", title: "覆盖默认键" } }, required: node.config.operation === "put" ? ["value"] : [] };
    if (node.type === "core.tool") return toolInputSchema(node);
    if (node.type === "core.function") return functionInputSchema(node);
    if (node.type === "core.transform") return operations?.[String(node.config.operationRef ?? "")]?.inputSchema ?? { type: "object" };
    if (node.type === "core.subgraph" && workflowReferenceInNode(node)) { const state = referenceDocumentFor(node); return state?.status === "ready" ? state.document.definition.inputSchema : { type: "object", properties: {} }; }
    return { type: "object", properties: {} };
  }
  function dropWorkbenchBinding(target: string | null, binding: Binding): string | undefined {
    if (!selectedNode || readOnly) return;
    const result = applyWorkbenchBinding(selectedNode.inputs, {
      mode: selectedNode.type === "core.tool" ? "schema" : "declared",
      inputSchema: nodeParamSchema(selectedNode),
      target,
      binding,
      nodeLabel: selectedNode.label,
    });
    if (result.applied) applyNodeParams(selectedNode, result.inputs);
    return result.message;
  }
  function workbenchBindingHint(node: WorkflowNodeV2): string {
    return node.type === "core.tool" ? workbenchUseHint("schema", toolInputSchema(node), node.inputs) : "";
  }
  function openNodeWorkbench(focus: "config" | "test") {
    if (!rootController.observedRunId && rootController.history[0]) rootController.selectRun(rootController.history[0]);
    setOutputAddNode(null); setDebugFocus(focus); setDebugOpen(true);
  }
  const selectedNodeTool = controller.tools.find(tool => tool.ref === selectedNode?.config.toolRef);
  function nodeFooter(node: WorkflowNodeV2) {
    if (executionBlocked) return <p className="wf-field-note">{executionBlocked}</p>;
    if (frozenRefs) return <p className="wf-field-note">只读查看{frozenRefs.label}的工作流定义。</p>;
    if (readOnly) return <p className="wf-field-note">正在查看运行记录；返回流程编辑后可配置和测试节点。</p>;
    const features = frontendCapabilities({ ...definition, nodes: [node] }, environment?.capabilities ?? []);
    if (features.length) return <p className="wf-field-note">当前执行环境缺少以下能力：{features.join("、")}。配置会保存；请检查环境后再运行。</p>;
    if (nodeAuthoring(node).interrupt) return <p className="wf-field-note">此节点使用真实中断与检查点恢复。请运行完整工作流，在该节点的气泡中回应后继续；单独节点测试不处理等待回应。</p>;
    const reason = nodeIssueReason(nodePreflightIssues.get(node.id));
    if (reason) return <div className="wf-test-block"><button type="button" className="primary" disabled title={reason}>测试</button><small role="status">先修复本节点：{reason}</small></div>;
    return <button type="button" className="primary" onClick={() => openNodeWorkbench("test")}>测试</button>;
  }
  // A saved revision may invalidate a case without changing the selected case id.
  // Keep the old execution in history only. A layout-only save preserves the run association.
  const staleCase = Boolean(caseKey && !executionView && !tools.pending && terminal && run &&
    run.revision < rootController.definition.revision && !assessment);
  useLayoutEffect(() => {
    if (!staleCase) return;
    rootController.exitObservation();
    if (tab === "run") setInspectorOpen(false);
  }, [staleCase]);
  const feedback = !staleCase && (terminal || Boolean(retained));
  const reviewPage = feedback && resultPage === "review";
  const stepsPage = feedback && resultPage === "steps";
  const inspectResult = (page: ResultPage) => {
    setHistoryOpen(false);
    setResultPage(page);
    showTab("run");
  };
  const recoveredStep=controller.steps.find(step=>step.runId===record?.runId&&step.recovery);
  const previousResult=!!record && !executionView && (rootController.definitionDirty || record.revision!==rootController.definition.revision);
  const unconfirmed=Boolean(caseKey && practice && !executionView && record?.status==="success" && record.runId!==savedRunId);
  const resultStatus = previousResult ? "旧结果 · v"+record.revision+(record.status==="success"?" 已完成":" "+observationStatus)
    : unconfirmed ? (tools.pending?"核对运行证明…":"本次未计入任务")
    : record?.status === "success" ? recoveredStep?.recovery
    ? "已完成 · "+recoveredStep.recovery.message+(recoveredStep.recovery.mode==="failure"?"，已转失败分支":"，已记录不可用")
    : "运行成功" : observationStatus;
  const resultSource = previousResult ? "工作流已修改，请重新运行" : executionView ? "历史运行记录" : retained || (caseKey && controller.runOrigin === "history")
    ? "上次运行结果" : controller.runOrigin === "history" ? "历史运行记录" : "本次执行";
  const resultPreview = presentedRunError?.title ||
    (resultLoading ? "正在读取运行结果…" : finalResult?.preview || "");
  const viewOpen = inspectorVisible && tab === "run";
  const dockVisible = !executionView && feedback && !viewOpen && !(narrow && (inspectorVisible || resourcePanelOpen || historyOpen));
  const panelOverCanvas = (viewOpen && feedback) || (snapshotControls?.panelOpen && initializedView === canvasViewKey);
  const overlay = panelOverCanvas ? (narrow ? "cover" : "side") :
    dockVisible && resultCardExpanded && !inspectorVisible && !resourcePanelOpen ? "bottom" : null;
  const activeStep = failureTarget?.nodeId ?? visibleSteps[Math.max(0, visibleSteps.length - 2)]?.nodeId;
  const manualCamera = useResultViewport(editorRoot, graphRef, canvasViewKey, overlay, activeStep);
  const outcome = record && viewOpen && (terminal || retained) ? (
    <div hidden={reviewPage || stepsPage}><RunFeedback key={record.runId} record={record} status={resultStatus} source={resultSource}
      result={finalResult} loading={resultLoading} definition={resultSnapshot?.definition}
      steps={saved?.steps ?? rootController.steps} detail={!!saved || rootController.observationComplete}
      references={saved?.references ?? (runReferences?.available ? runReferences.targets.map(item => item.definition) : [])}
      input={executionView ? <RunInputSnapshot run={record} currentRevision={rootController.definition.revision} historical/> : undefined}
      inputLocked={callerInputReadOnly} currentRevision={rootController.definition.revision}
      onCopy={() => void copyReadableResult()}
      copyNotice={copyFeedback?.runId === record.runId && <span role="status">{copyFeedback.message}</span>}
      extra={run && <>
    {outputReference ? <button onClick={()=>void controller.operation(async()=>{
      const result=await workflowApiV2.artifact(outputReference);
      const url = result.url && /^(?:https?:\/\/[^/]|\/(?!\/))/.test(result.url) ? result.url : undefined;
      setArtifactContent({runId:run.runId,value:result.content,url});
    })}>读取输出产物</button> : null}
    {outputReference && artifactContent?.runId===run.runId ? <>
      {artifactContent.url ? <a href={artifactContent.url} target="_blank" rel="noreferrer">打开输出产物</a> : null}
      {artifactContent.value !== undefined ? <pre>{JSON.stringify(artifactContent.value,null,2)}</pre> : null}
    </> : null}
        {run.status !== "success" && run.output === undefined && run.finalState !== undefined &&
          <details><summary>技术详情（原始流程数据）</summary><pre>{JSON.stringify(run.finalState,null,2)}</pre></details>}
      </>}
      environment={run ? <>
        <p>环境 {run.environmentRef} · 工作流 v{run.revision}{run.variableEnvironment && " · " + run.variableEnvironment}</p>
        <p>业务验证{run.verification === "unverified" ? "尚未完成" : run.verification === "passed" ? "通过" : "未通过"}</p>
        <button onClick={()=>{setSnapshotFocus(null);setSnapshotPath([]);void controller.operation(async()=>setSnapshot(inspection ?? controller.runSnapshot ?? await workflowApiV2.get(run.workflowId,run.revision)));}}>查看执行修订的定义与布局</button>
      </> : <p>工作流 v{record.revision} · 仅保留案例快照，执行环境未记录。</p>}
      actions={!readOnly && browserWorkflow && <>
        {caseKey ? <button disabled={lockContext || !tools.rerunCase || tools.pending}
          onClick={tools.rerunCase}>重新运行当前案例</button> :
          callerInputReadOnly ? <button disabled={lockContext} onClick={() => requestRun()}>使用指定输入重新运行</button> :
          run && <button title={run.revision!==definition.revision?`原运行修订 ${run.revision}；将创建当前修订 ${definition.revision} 的新运行`:undefined} disabled={lockContext || !resourcesReady || !run.inputReuse?.available} onClick={()=>requestRun(run)}>{run.revision!==definition.revision?"用当前修订和相同输入重跑":run.inputReuse?.complete?"使用相同输入重新运行":"补齐缺失输入后重新运行"}</button>}
        {run && !readOnly&&!callerInputReadOnly&&run.revision!==definition.revision&&run.inputReuse?.complete?<button onClick={()=>void replayOriginal()}>使用原修订重跑</button>:null}
      </>}
    /></div>
  ) : null;
  const undoActions = <>
    <button title="撤销 Ctrl/Cmd+Z" aria-label="撤销" disabled={readOnly||!controller.canUndo} onClick={controller.undo}><Undo2 size={17}/></button>
    <button title="重做 Ctrl+Y / Shift+Cmd+Z" aria-label="重做" disabled={readOnly||!controller.canRedo} onClick={controller.redo}><Redo2 size={17}/></button>
  </>;
  const contextLink = tools.link?.(lockContext || editorHasDraft);
  const packageActions=localApi&&!detached?<div className="wf-package-actions" data-dismiss="">
    {!readOnly&&<button type="button" disabled={controller.busy||running} onClick={()=>void prepareTransfer("import")}><Upload size={15}/>导入</button>}
    <button type="button" onClick={exportDocument}><Download size={15}/>导出</button>
    <button type="button" onClick={()=>toggleTab("graph")}><Settings2 size={15}/>流程设置</button>
  </div>:null;
  const compactTransfer=narrow||Boolean(tools.picker);
  return <JsonDraftProvider drafts={providerValue} onPending={pending}>{referenceTarget || detached ? null : <WorkflowLeaveBlocker dirty={controller.dirty || controller.inputDirty} pendingFields={pendingFields.length} allowLeave={allowLeave} control={blockerControl} onBlockedChange={setBlockerBlocked} />}<main ref={editorRoot} className={`wf-v2-workspace wf-unified ${readOnly ? "read-only" : ""}`} style={{ "--wf-inspector-width": tab === "state" ? "640px" : tab === "run" && !narrow ? "clamp(314px, calc(100% - 632px), 500px)" : tab==="node" && selectedNode ? (["core.function","core.llm","core.confirm"].includes(selectedNode.type)?"440px":"396px") : "460px", "--wf-result-right": resourcePanelOpen ? "484px" : inspectorVisible ? "calc(var(--wf-inspector-width) + 24px)" : "16px" } as CSSProperties} tabIndex={-1} onBlur={controller.endEditGroup} onPointerUp={controller.endEditGroup}>{navigation}
    {!detached && <EduFlowAssistant className={inspectorVisible || resourcePanelOpen || historyOpen ? "wf-assistant-clear" : ""} context={assistantWorkflowContext} contextLabel={assistantWorkflowLabel} composerDisabled={assistantUnavailable} />}
    <header className={"wf-v2-topbar" + (detached ? "" : " wf-compact-bar")}>
      <button className="wf-topbar-back" disabled={tools.pending} aria-label={snapshotControls?.backLabel ?? tools.back ?? (reference ? `返回调用节点：${reference.caller.nodeLabel}` : launchContext ? "返回实践任务" : "返回工作流库")} title={snapshotControls?.backLabel ?? tools.back ?? (reference ? `返回调用节点：${reference.caller.nodeLabel}` : launchContext ? "返回实践任务" : "返回工作流库")} onClick={requestBack}><ArrowLeft size={18}/></button><div className="wf-name"><small>工作流</small><div className="wf-name-line"><span ref={nameMeasureRef} className="wf-name-measure" aria-hidden="true">{workflowName || " "}</span><input ref={nameInputRef} aria-label="工作流名称" title={workflowName} style={{ width: workflowNameWidth }} value={workflowName} readOnly={readOnly} onChange={event => rootController.editDefinition(current => ({...current,name:event.target.value}),"name")} /><span className="wf-revision-badge">{detached && !rootController.definition.revision ? "模板" : (executionView ? "流程版本 " : "v") + (inspection?.definition.revision ?? rootController.definition.revision)}</span></div></div><div className="wf-bar-status">{frozenRefs || snapshotControls?.source==="submission" ? <span className="wf-save-state ready" role="status">{frozenRefs?.label ?? "提交版本"} · 只读</span> : snapshotRun ? <span className="wf-save-state ready" role="status">{snapshotControls?.source==="teaching"?"教学试运行":"运行版本 · 只读"}</span> : executionView ? <span className={`wf-save-state ${executionTone(observedState.phase)}`} role="status">{observationStatus}</span> : readOnly ? <span className="wf-save-state ready" role="status">只读 · {observationStatus}</span> : <span className={`wf-save-state ${autoSaveFailed ? "failed" : autoSaving || (controller.busy && controller.dirty) ? "saving" : controller.dirty ? "dirty" : "ready"}`} role="status" aria-live="polite"><i aria-hidden="true" />{autoSaveFailed ? "保存失败" : autoSaving || (controller.busy && controller.dirty) ? "保存中…" : controller.dirty ? "有未保存修改" : "已保存"}</span>}</div>
      {!narrow && contextLink}
      {!tools.pending && !tools.courseStatus && tools.badge}
      {tools.courseStatus}
      {narrow && tools.link && !tools.picker && !caseKey && <span className="wf-debug-mobile">调试不计入任务</span>}
      <div className="wf-v2-topbar-actions">
        {tools.picker?.(lockContext)}
        {!compactTransfer&&packageActions}
        {!detached && !narrow && undoActions}
        {!detached && <ToolMenu label="更多工作流操作" attention={resourceUpdates.length > 0 || autoSaveFailed}>
          {compactTransfer&&packageActions}
          {narrow && <div className="wf-compact-context">
            <span title={workflowName}>{workflowName} · v{rootController.definition.revision}</span>
            {tools.picker && <input className="wf-compact-rename" aria-label="修改工作流名称" value={workflowName}
              readOnly={readOnly} onChange={event => rootController.editDefinition(current => ({ ...current, name: event.target.value }), "name")} />}
            {contextLink}
            {tools.badge}
            <div>{undoActions}</div>
          </div>}
          {browserWorkflow && !readOnly && workflowApiV2 instanceof BrowserWorkflowApi ? <BrowserWorkflowSync api={workflowApiV2} dirty={editorHasDraft || controller.definitionDirty || !!controller.inputInvalid} key={definition.workflowId} accountId={ownerId} document={{ definition, editor }} onFlush={async () => {
      if (controller.definitionDirty || controller.dirty) {
        const saved = await controller.saveDocument({ silent: true });
        if (!saved) throw new Error("本机工作流未保存。");
      }
      if (!(workflowApiV2 instanceof BrowserWorkflowApi)) throw new Error("当前工作流无法同步到云端。");
      return workflowApiV2.buildCloudDocument(await workflowApiV2.get(definition.workflowId));
    }} /> : null}{!detached && <VariableEnvironmentSelect environments={variableEnvironments} value={variableEnvironmentId} disabled={readOnly} resourceUpdates={resourceUpdates.length} resourcesOpen={resourcePanelOpen} onToggleResources={toggleResourcePanel} onChange={id=>{setVariableEnvironmentId(id);controller.setVariableEnvironment(id);try{window.localStorage.setItem(`eduflow.workflow.variableEnvironment.${rootController.definition.workflowId}`,id);}catch{/* presentation preference only */}}}/> }
        </ToolMenu>}
        {(!readOnly && (!running || tools.pending)) && tools.actions}
        {snapshotControls?.actions}{!detached && !running && !(practice && launchContext?.deliveryId) && <button className="primary" disabled={controller.busy || !environment || readOnly || !resourcesReady} title={!resourcesReady ? resourcesBlockedMessage : undefined} onClick={() => requestRun()}><Play size={17}/>运行</button>}{run && !["success","failed","cancelled","continued"].includes(run.status) ? <button disabled={controller.busy || controller.cancelPending} className="wf-workspace-cancel" aria-label={controller.cancelPending ? "正在提交取消" : "取消运行"} aria-busy={controller.cancelPending} onClick={() => void controller.cancel()}><Square size={16}/><span>{controller.cancelPending ? "正在提交取消…" : "取消"}</span></button> : null}
      </div>
    </header>
    {!(feedback && viewOpen) && tools.notice}
    {executionBlocked && !detached && <div className="wf-v2-notice wf-v2-env-notice wf-resources-loading" role="status"><span>{executionBlocked}</span></div>}
    {browserWorkflow&&!executionView&&observedState.phase==='waiting'?<span className="wf-run-submitted-hint" role="status">等待回应 · 请在节点气泡中填写并提交</span>:!tools.notice && controller.notice === runSubmittedNotice ? <span className="wf-run-submitted-hint" role="status">{caseKey || onAssignmentRun ? "正在运行 · 作业尚未提交" : "正在运行 · 编辑只影响下次运行"}</span> : null}
    {reference ? <div className={`wf-reference-context${reference.pinnedReadOnly ? " read-only" : ""}`} role="region" aria-label="调用上下文">
      <button type="button" className="wf-reference-context-back" aria-label={`返回调用节点：${reference.caller.nodeLabel}`} onClick={requestBack}><ArrowLeft size={14}/>返回调用节点</button>
      <nav className="wf-reference-context-trail" aria-label="调用路径">
        {referenceCrumbs.map((part, index) => <span key={`${part.kind}-${index}`} className={`wf-reference-context-part ${part.kind}`}>{index ? <span className="wf-reference-context-sep" aria-hidden="true">›</span> : null}{part.label}</span>)}
      </nav>
      {!frozenRefs && <span className="wf-reference-context-environment" data-availability={envAvailability} role="status">目标运行环境：{environment ? `${environment.name} · ${environment.environmentRef}` : controller.environmentRef}{envAvailability === "loading" ? " · 正在读取环境目录" : envAvailability === "unavailable" ? " · 当前不可用或无权访问" : ""}</span>}
      <div className="wf-reference-context-state">
        {reference.pinnedReadOnly
          ? <><span role="status">{reference.archived ? `目标已归档，只读查看版本 ${reference.pinnedRevision}` : `只读查看固定版本 ${reference.pinnedRevision}${reference.latestRevision !== undefined && reference.latestRevision !== reference.pinnedRevision ? `（目标最新版本 ${reference.latestRevision}）` : ""}`}</span>{reference.onEditLatest ? <button type="button" className="primary" onClick={reference.onEditLatest}>编辑最新版本</button> : null}</>
          : definition.revision > reference.pinnedRevision
            ? <span role="status">正在编辑最新版本 {definition.revision}；父引用仍为版本 {reference.pinnedRevision}，保存不会改变父引用。</span>
            : <span role="status">固定引用版本 {reference.pinnedRevision} · 目标当前最新</span>}
      </div>
    </div> : null}
    {visibleError ? <div className="wf-v2-alert" role="alert"><AlertTriangle size={18}/><span>{visibleError}</span>{controller.inputInvalid ? <button onClick={locateInputError}>定位外部调用数据</button> : pendingFields.length ? <button onClick={locatePendingEdit}>定位未完成编辑</button> : null}{controller.saveConflict ? <button onClick={() => setDialog("conflict")}>查看保存冲突</button> : null}<button onClick={() => { setPendingAction(null); controller.setError(""); }}>关闭</button></div> : null}{controller.notice && controller.notice !== runSubmittedNotice ? <div className={`wf-v2-notice ${controller.notice.includes("未通过") ? "warning" : ""}`} role="status">{controller.notice}</div> : null}
    {!historyOpen && !readOnly && resourcesLoading ? <div className="wf-v2-notice wf-v2-env-notice wf-resources-loading" role="status"><Loader2 size={15} aria-hidden="true" className="spin"/><span>{browserWorkflow ? "正在加载资源与工具目录，完成后即可运行和测试节点。" : "正在加载资源与工具目录。"}</span>{controller.toolsError ? <button type="button" onClick={() => void controller.refreshTools()}>重试加载工具</button> : null}</div> : !readOnly && controller.toolsError ? <div className="wf-v2-notice wf-v2-env-notice warning" role="alert"><span>工具目录加载失败：{controller.toolsError}</span><button type="button" onClick={() => void controller.refreshTools()}>重试加载工具</button></div> : null}
    {syncWarning && <div className="wf-v2-notice warning" role="status"><span>暂时无法检查云端更新，已打开本机版本。可在右上角「更多工作流操作 → 数据同步」重新读取。</span></div>}
    {referenceNotice ? <div className={`wf-v2-notice ${referenceNotice.includes("待修复") ? "warning" : ""}`} role="status"><span>{referenceNotice}</span><button type="button" onClick={() => setReferenceNotice("")}>关闭</button></div> : null}
    {referenceSaveBlocked && controller.dirty ? <div className="wf-v2-notice warning" role="status"><span>{referenceUnavailable ? "调用目标或固定版本无法读取，草稿会保留，但修复或更换目标后才能保存或运行。" : referenceLoading ? "正在读取调用目标与固定版本，草稿会保留；读取完成后会重新校验接口映射。" : "调用工作流的接口映射尚未完成，草稿会保留，但修复后才能保存或运行。"}</span><button type="button" disabled={referenceLoading && !referenceUnavailable} onClick={() => { const first = firstBlockingReferenceUsage(referenceValidation); if (first) locateReferenceUsage(first); }}>定位调用节点</button></div> : null}
    {runBlockedIssues.length ? <div className="wf-v2-run-blocked" role="alert"><AlertTriangle size={17}/><div className="wf-v2-run-blocked-copy"><strong>运行前发现 {runBlockedIssues.length} 处问题</strong><span>{runBlockedIssues[0].summary ?? `${runBlockedIssues[0].title}：${runBlockedIssues[0].detail}`}</span></div><button type="button" onClick={() => locatePreflightIssue(runBlockedIssues[0])}>{blockedMcp(runBlockedIssues[0])?"验证连接":"定位"}</button><button type="button" className="wf-v2-run-blocked-close" aria-label="关闭运行前提示" onClick={() => setRunBlockedIssues([])}>×</button></div> : null}
{!snapshotRun && (envAvailability === "error" || envAvailability === "unavailable") ? <div className="wf-v2-notice wf-v2-env-notice warning" role="alert"><span>{envAvailability === "error" ? `工作流服务暂时不可用，暂时无法校验和运行${controller.environmentError ? `：${controller.environmentError}` : "。"}` : reference ? `目标运行环境「${controller.environmentRef}」当前不可用或无权访问，无法加载工具、校验或运行；不会回退到其他环境。请返回调用节点更换环境。` : controller.environments.length ? `所选运行环境「${controller.environmentRef}」当前不可用或无权访问，请选择本人已获授权的环境。` : "当前账号没有可用的运行环境，无法加载工具、校验或运行。"}</span><button type="button" disabled={controller.busy} onClick={() => void controller.refreshEnvironments()}>重试连接</button></div> : null}
    {changing&&!readOnly&&selectedNode?.id===changing.node.id&&<ProcessorChange graph={definition} source={changing.node} tools={controller.tools} initial={changing.tool?.ref??changing.target}
      close={()=>setChanging(undefined)} create={section=>{setChanging(undefined);createNodeResource(section,changing.node)}}
      apply={next=>{controller.editDefinition(()=>next);setChanging(undefined);setNodeTab("config")}}/>}
    {localApi&&transfer&&<WorkflowTransfer api={localApi} request={transfer} close={()=>setTransfer(null)}/>}
    {setupOpen&&<WorkflowSetup models={missingModels} selectModel={id => {
      openSetup(false);
      setSelection(id); setEdgeSelection(null); setNodeTab("config"); showTab("node");
      requestAnimationFrame(() => document.querySelector<HTMLSelectElement>('.wf-model-select select')?.focus());
    }} rows={requiredConnections} account={ownerId} close={()=>openSetup(false)} edit={item=>{openSetup(false);editToolResource(item.tools[0])}}/>}
    <div className="wf-setup-notices">
      {localApi&&!readOnly&&!detached&&!executionView&&blockedCount>0&&<div className="wf-v2-notice warning" role="status"><span>还有 {blockedCount} 项连接需要配置或验证</span><button onClick={()=>openSetup(true)}>立即配置</button></div>}
      {localApi&&!detached&&!readOnly&&pendingCount>0&&<div className="wf-v2-notice" role="status"><span>还有 {pendingCount} 项资源需要配置</span><button type="button" onClick={()=>void prepareTransfer("configure")}>配置我的资源</button></div>}
      {!detached && !historyOpen && !executionView && unresolved.length ? <div className="wf-v2-notice" role="status"><span>该流程有 {unresolved.length} 项执行能力未绑定。</span><button type="button" onClick={()=>showTab("environment")}>去绑定</button></div> : null}
    </div>
    {visibleDiagnostics.length ? <section className="wf-problems" aria-label="问题摘要"><strong data-config-field="问题摘要" tabIndex={-1}>{visibleDiagnostics.length} 个问题</strong>{visibleDiagnostics.map((item,index) => { const text = diagnosticText(item,definition); return <button key={`${item.code}-${index}`} onClick={() => locateDiagnostic(item)}>{text.location}：{text.title}</button>; })}</section> : null}
    <ReactFlowProvider>
    <div className="wf-v2-body">
    <div className={`wf-floating-left${snapshotRun && snapshotControls?.playback ? " wf-show-playback" : ""}`}>{snapshotRun ? snapshotControls?.playback && <SnapshotPlayback key={snapshotRun.runId} steps={snapshotRun.steps} onStep={step => {
      const path = step.graphPath ?? [];
      snapshotControls?.onInspect();
      if (JSON.stringify(path) !== JSON.stringify(safePath)) navigateGraph(path, {context:"history", selectNodeId:step.nodeId});
      setSelection(step.nodeId); setEdgeSelection(null); setNodeTab("execution"); setSelectedStepId(step.stepId); showTab("node"); revealNodeBesidePanel(step.nodeId);
    }}/> : <><button aria-label="添加步骤" disabled={readOnly} aria-pressed={standalonePaletteOpen} onClick={togglePalette}><Plus size={18}/>添加步骤</button>{browserWorkflow ? <button type="button" className="wf-assistant-trigger" onClick={() => window.dispatchEvent(new Event("eduflow:assistant-open"))}><Sparkles size={16}/>工作流助手</button> : <div className="wf-assistant-trigger-group"><button type="button" className="wf-assistant-trigger" aria-label="助手提议 · 预览" aria-pressed={assistantPreviewOpen} aria-describedby="wf-assistant-preview-note" disabled={!assistantProposal} onClick={() => setAssistantPreviewOpen(value => !value)}><Sparkles size={16}/>助手提议 · 预览</button><small id="wf-assistant-preview-note" className="wf-assistant-trigger-note" role="note">{assistantProposal ? "示例数据 · 只读，不会分析当前流程或修改画布" : "示例预览尚未接入：当前没有可显示的示例建议"}</small></div>}</>}{(safePath.length > 0 || projectionRoot.definition.nodes.some(node => node.type === "core.subgraph" && Boolean(graphInNode(node)))) ? <nav className="wf-graph-crumb" aria-label="子图路径">{safePath.length ? <button type="button" className="wf-graph-back" aria-label={`返回调用节点：${callerNode?.label ?? "上层画布"}`} title={`返回调用节点：${callerNode?.label ?? "上层画布"}`} onClick={()=>navigateGraph(safePath.slice(0,-1),{selectNodeId:safePath[safePath.length-1]})}><ArrowLeft size={13}/>返回调用节点</button> : null}{safePath.length ? <span className="wf-graph-separator" aria-hidden="true"/> : null}{safePath.length ? <button type="button" onClick={()=>navigateGraph([])}>主流程</button> : <span className="wf-graph-current" aria-current="page">主流程</span>}{safePath.map((id,index)=>{const label=graphAtPath(projectionRoot.definition,safePath.slice(0,index)).nodes.find(node=>node.id===id)?.label??id;return index===safePath.length-1?<span key={`${id}-${index}`} className="wf-graph-current" aria-current="page">› {label}{currentScopeReference?<small className="wf-graph-reference-version"> · 目标版本 {currentScopeReference.revision} · 环境 {currentScopeReference.environmentRef}{currentScopeReference.targetAvailable?"":" · 快照缺失"}</small>:null}</span>:<button key={`${id}-${index}`} type="button" onClick={()=>navigateGraph(safePath.slice(0,index+1))}>› {label}</button>;})}</nav> : null}</div>
    <nav className="wf-floating-tools" aria-label="工作区工具">
      {resourceUpdates.length ? <button type="button" className="wf-resource-updates" onClick={()=>showTab("environment")} title="打开本流程资源，逐个升级">已有 {resourceUpdates.length} 个资源新版本</button> : null}
      <button aria-label="打开数据面板" aria-pressed={inspectorOpen&&tab==="state"} onClick={()=>{snapshotControls?.onInspect();toggleTab("state");}}><Braces size={16}/>数据</button>
      <details className="wf-canvas-more"><summary aria-label="更多画布操作" title="更多画布操作"><MoreHorizontal size={16}/></summary><div className="wf-canvas-more-menu" role="menu"><button type="button" role="menuitem" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");exportDocument();}}><Download size={14}/>导出</button><button type="button" role="menuitem" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");showTab("graph");}}><Settings2 size={14}/>流程设置</button>{!snapshotRun && !frozenRefs && <button type="button" role="menuitem" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");void openVersions();}}><History size={14}/>版本与恢复</button>}</div></details>
    </nav>
    {startCardsDismissed && !readOnly && !inspectorOpen && !paletteOpen && definition.nodes.length===2 && definition.transitions.length===1 && <div className="wf-quick-start">
      <strong>开始 → 添加步骤 → 结束</strong>
      <button onClick={()=>addNode(fileFields(definition.inputSchema).length?"core.tool":"core.llm",definition.transitions[0].id)}>{fileFields(definition.inputSchema).length?"调用工具":"使用模型"}</button>
      <button onClick={()=>openInsertion(definition.transitions[0].id)}>全部步骤</button>
    </div>}
    {paletteOpen ? <ComponentLibrary key={insertionEdgeId === null ? "standalone" : `edge:${insertionEdgeId}`} readOnly={readOnly} insertEdge={insertionEdgeLocation(definition, insertionEdgeId)} onAdd={addNode} onClose={closePalette} footer={<details><summary>工作流操作</summary><button disabled={controller.dirty||readOnly} onClick={()=>void controller.operation(async()=>{const result=await workflowApiV2.copy(rootController.definition.workflowId,rootController.definition.revision);onOpen(result.workflowId);})}><Copy size={16}/>复制已保存版本</button><button disabled={readOnly} onClick={()=>setDialog("archive")}><Trash2 size={16}/>归档工作流</button></details>}/> : null}
    <section className={`wf-v2-canvas ${executionView&&!inspection?"loading-snapshot":""}`} aria-label="工作流画布">{executionView&&!inspection?<div className="wf-snapshot-loading" role={rootController.runSnapshotError ? "alert" : "status"}>{rootController.runSnapshotError ? <><p>无法读取本次运行的只读快照。</p><button type="button" onClick={rootController.retryRunSnapshot}>重新读取</button></> : "正在加载所选运行的只读快照…"}</div>:null}<EdgeInsertionContext.Provider value={readOnly ? null : openInsertion}><EdgeAnchorContext.Provider value={readOnly ? null : setEdgeAnchor}><EdgeAnchorPreviewProvider key={canvasIdentity}><EdgeEditingContext.Provider value={(id,point,index,phase) => { const current = editor.edges[id]?.routing; const points = [...(current?.points ?? [])]; points[index] = point; setRouting(id,{...current,version:1,mode:"manual",points},`route-${id}`); if (phase === "end") controller.endEditGroup(); }}><div className="wf-v2-graph-stage" data-framing={!emptyCanvas && !!nodes.length && cameraReady!==canvasViewKey && !settledViews.current.has(canvasViewKey)} onFocusCapture={revealKeyboardNode} onDragOver={event=>{if(event.dataTransfer.types.includes("application/x-eduflow-node"))event.preventDefault();}} onDrop={event=>{const type=event.dataTransfer.getData("application/x-eduflow-node");if(!type)return;event.preventDefault();const position=graphRef.current?.screenToFlowPosition({x:event.clientX,y:event.clientY});addNodeAt(type,position);}}>
      {/* Drag-start selection would open the inspector through onNodesChange. */}
      <ReactFlow key={canvasIdentity} selectNodesOnDrag={false} autoPanOnNodeFocus={false} ariaLabelConfig={canvasAria} nodes={emptyCanvas ? [] : nodes} edges={emptyCanvas ? [] : edgesWithMeasuredPorts(edges,nodes,readyPorts)} nodeTypes={canvasTypes} edgeTypes={edgeTypes} onInit={instance => { graphRef.current = instance; setInitializedView(canvasViewKey); const restore = pendingScopeRestore.current; let initialView: Promise<boolean>; if (restore && restore.viewKey === canvasViewKey) { pendingScopeRestore.current = null; settledViews.current.add(canvasViewKey); pendingInitialView.current = null; setViewZoom(restore.viewport.zoom); initialView = instance.setViewport(restore.viewport); } else { if (!settledViews.current.has(canvasViewKey)) pendingInitialView.current = canvasViewKey; const saved = scopeViews.current.get(canvasIdentity) ?? scopeViews.current.get(canvasViewKey) ?? editor.viewport; initialView = saved ? instance.setViewport(saved) : instance.fitView({ ...overviewFitOptions }); } void initialView.then(()=>{if(graphRef.current===instance&&!executionView&&pendingInterrupt&&JSON.stringify(pendingInterrupt.graphPath??[])===JSON.stringify(safePath))locateResponse(pendingInterrupt.nodeId);}).then(()=>{if(graphRef.current===instance&&resolvedInitialFocus&&!restore)void instance.fitView({nodes:[{id:resolvedInitialFocus.nodeId}],minZoom:.9,maxZoom:1,duration:0});}); }} onConnect={connect} onReconnect={(edge,connection) => connect(connection,edge.id)} edgesReconnectable={!readOnly} reconnectRadius={18} onBeforeDelete={async ({nodes:removedNodes,edges:removedEdges}) => { if(removedNodes.length || removedEdges.length) deleteElements(removedNodes.map(node=>node.id),removedEdges.map(edge=>edge.id)); return false; }} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onNodeClick={(_,node) => {snapshotControls?.onInspect();setSpotlightNodeId(null);setSelection(node.id);setEdgeSelection(null);setNodeTab(showExecution ? "execution" : "config");showTab("node");revealNodeBesidePanel(node.id);}} onEdgeClick={(_,edge) => {snapshotControls?.onInspect();setEdgeSelection(edge.id);setSelection(null);showTab("node");}} onEdgeMouseEnter={(_,edge)=>setHoveredEdgeId(edge.id)} onEdgeMouseLeave={()=>setHoveredEdgeId(null)} onPaneClick={()=>{setSpotlightNodeId(null);setAssistantPreviewOpen(false);clearSelection();}} nodesDraggable={!readOnly} nodesConnectable={!readOnly} onMoveStart={event => { if (event) { manualCamera(); panelViewport.current = null; } }} onMoveEnd={(_,viewport) => { scopeViews.current.set(canvasIdentity,viewport); scopeViews.current.set(canvasViewKey,viewport); setViewZoom(viewport.zoom); }} minZoom={.02} maxZoom={1.7} deleteKeyCode={readOnly?null:["Backspace","Delete"]}><Background gap={20}/>{(waitingBubble || bubblesOpen && (snapshotRun || run && (executionView || run.revision===definition.revision&&!controller.definitionDirty))) ? <ExecutionBubbles definition={displayedDefinition} editor={displayedEditor} steps={visibleSteps} events={visibleEvents} sizes={measurements} onOpen={openExecution} waiting={waitingBubble} showCompleted={bubblesOpen}/> : null}{minimapOpen?<MiniMap style={{width:150,height:96}} pannable zoomable/>:null}</ReactFlow>
      {waitingBubble && waitingNode && waitingPoint && collapsedWaitingRun !== waitingBubble.runId ? <WaitingResponseBubble
        key={`${waitingBubble.runId}:${waitingBubble.nodeId}`}
        waiting={waitingBubble}
        onClose={() => setCollapsedWaitingRun(waitingBubble.runId)}
        label={waitingNode.label}
        x={waitingPoint.x}
        y={waitingPoint.y + (measurements[waitingNode.id]?.height ?? 140) + 20}
      /> : null}
    </div></EdgeEditingContext.Provider></EdgeAnchorPreviewProvider></EdgeAnchorContext.Provider></EdgeInsertionContext.Provider>{assistantPreviewOpen && assistantProposal ? <AssistantProposalCard proposal={assistantProposal} position={assistantPreviewPosition} onClose={() => setAssistantPreviewOpen(false)} /> : null}{launchContext ? <WorkflowOverview definition={displayedDefinition} /> : null}<div className="wf-canvas-tools-bottom">
      {browserWorkflow && pendingThread && pendingInterrupt && observedState.phase === "waiting" && (executionView || collapsedWaitingRun === pendingThread.currentRunId) ? <button type="button" className="wf-waiting-entry" onClick={() => locateResponse(pendingInterrupt.nodeId, pendingInterrupt.graphPath, pendingInterrupt.id)}>处理待办 · {pendingInterrupt.title}</button> : null}
      <div className="wf-canvas-toolbar" role="toolbar" aria-label="画布视图"><button type="button" aria-label="缩小" title="缩小" onClick={()=>{manualCamera();void graphRef.current?.zoomOut({duration:150});}}><ZoomOut size={14}/></button><button type="button" className="wf-zoom-value" aria-label={`缩放比例 ${Math.round(viewZoom*100)}%，点击重置为 100%`} title="重置为 100%" onClick={()=>{manualCamera();void graphRef.current?.zoomTo(1,{duration:180});}}>{Math.round(viewZoom*100)}%</button><button type="button" aria-label="放大" title="放大" onClick={()=>{manualCamera();void graphRef.current?.zoomIn({duration:150});}}><ZoomIn size={14}/></button><span className="wf-canvas-toolbar-divider" aria-hidden="true"/><button type="button" aria-label="适应画布" title="适应画布" onClick={fitCanvas}><Maximize size={14}/></button><button type="button" aria-label="小地图" title="小地图" aria-pressed={minimapOpen} onClick={()=>setMinimapOpen(!minimapOpen)}><MapIcon size={14}/></button><span className="wf-canvas-toolbar-divider" aria-hidden="true"/><button type="button" aria-label="运行结果气泡" title="运行结果气泡" aria-pressed={bubblesOpen} onClick={()=>setBubblesOpen(!bubblesOpen)}><MessageSquareText size={14}/></button></div><button ref={historyTrigger} type="button" className="wf-history-button" aria-label="运行历史" title="运行历史" aria-expanded={snapshotControls?.panelOpen ?? historyOpen} onClick={snapshotControls?.onHistory ?? (historyOpen ? closeHistoryList : openHistoryList)}><History size={17} aria-hidden="true"/></button></div>{emptyCanvas ? <EmptyCanvasStart templates={starterTemplates} loading={starterLoading} error={starterError} hasModel={Boolean(activeEnvironment?.providers.length)} onPick={template=>void applyStarterTemplate(template)} onBlank={()=>{setStartCardsDismissed(true);setPendingNodeFocus({nodeId:definition.entryNodeId,graphPath:[]})}} onRetry={()=>setStarterRetry(value=>value+1)} onBrowse={browseStarters ? undefined : () => setBrowseStarters(true)}/> : null}{executionView && !snapshotRun?<div className={`wf-history-banner ${executionTone(observedState.phase)}`}><span>{historyRunBannerText(run, observationStatus, value => relativeRunTime(value) || new Date(value).toLocaleString("zh-CN"))}</span><button type="button" onClick={() => { returnToCanvas(); historyTrigger.current?.focus(); }}>返回画布</button>{run && ["success","failed","cancelled","continued"].includes(run.status) ? <button type="button" onClick={() => showTab("run")}>查看结果</button> : null}{assignmentRunAction}</div>:null}{dockVisible && (
        <RunDock key={resultId}
          status={resultStatus}
          success={!previousResult && !unconfirmed && record?.status === "success"}
          preview={resultPreview === resultStatus ? "" : resultPreview.replace(/\s+/g, " ").trim().slice(0, 180)}
          caption={record ? ["v"+record.revision,runTime(record)].filter(Boolean).join(" · ") : undefined}
          collapsed={!resultCardExpanded || inspectorVisible || resourcePanelOpen}
          toggle={() => {
            if (inspectorVisible || resourcePanelOpen) {
              setInspectorOpen(false);
              setResourcePanelOpen(false);
              setResultCardExpanded(true);
            } else setResultCardExpanded(!resultCardExpanded);
          }}
          inspect={inspectResult} action={assignmentRunAction}>
          {presentedRunError ? <p className="wf-run-result-message">{presentedRunError.message}</p> :
            <div className="wf-run-result-answer">{resultLoading ? <p role="status">正在读取运行结果…</p> :
              finalResult?.rows || finalResult?.fields?.some(field=>Array.isArray(field.value))
                ? resultPreview.slice(0,180)
                : finalResult ? <FinalRunResult result={finalResult}/> : null}</div>}
          {assignmentResources && run?.status === "success" ? assignmentResources(run.runId) : null}
        </RunDock>
      )}</section>
    <aside className={`wf-v2-inspector ${inspectorOpen && (tab !== "node" || selectedNode || selectedEdge) ? "" : "closed"}`} data-tab={tab} aria-label="工作流详情">
    {(tab==="run" && feedback) || (tab === "node" && selectedNode) ? null : tab === "state" ? <header className="wf-panel-heading wf-data-heading"><span className="wf-data-icon" aria-hidden="true">{"{ }"}</span><div className="wf-data-heading-copy"><h2>数据</h2><p>流程中各节点共享的数据字段，节点里也可以直接添加</p></div><small>{Object.keys(displayedDefinition.state.schema.properties ?? {}).length} 个字段</small><button aria-label="关闭详情面板" onClick={()=>setInspectorOpen(false)}><X size={16}/></button></header> : <header className="wf-panel-heading"><h2>{({node:selectedEdge?"连线设置":"节点",graph:"流程设置",run:"运行",evaluation:"改进建议",environment:"资源",export:"导出"})[tab]}</h2>{selectedNode && tab !== "run" ? <button aria-label="定位选中节点" onClick={()=>locateNodeOnCanvas(selectedNode.id)}>定位</button>:null}<button aria-label="关闭详情面板" onClick={()=>setInspectorOpen(false)}><X size={16}/></button></header>}
    <div ref={resultScroll} className={`wf-v2-inspector-scroll${tab === "node" && selectedNode ? " wf-node-scroll" : ""}`}>
    <div hidden={tab !== "environment"}><EnvironmentPanel definition={rootController.definition} environment={activeEnvironment} tools={controller.tools} locked={readOnly||Boolean(run&&!["success","failed","cancelled","continued"].includes(run.status))} onApplyBindings={bindings=>rootController.editDefinition(current=>applyCapabilityBindings(current,bindings))} onOpenResourceCenter={()=>openResourceCenter("apis")}/></div>
    <div hidden={tab !== "export" || browserWorkflow}><p>导出当前工作流定义、节点处理配置、流程数据与布局。</p><button onClick={exportDocument}><Download size={16}/>导出工作流 JSON</button>{exportNotice?<p role="status">{exportNotice}</p>:null}<p className="wf-field-note">文件不包含连接凭据。运行需要对应的 EduFlow 执行服务与授权环境。</p></div>
    <div hidden={tab !== "graph"} className="wf-flow-options">
      <div className="wf-flow-shortcuts">
        <button type="button" onClick={()=>{setStartCardsDismissed(true);setPendingNodeFocus({nodeId:definition.entryNodeId,graphPath:safePath})}}><Play size={16}/>运行时要提供什么<ChevronLeft size={14}/></button>
        {definition.nodes.filter(node=>node.type==="core.end").map(node=><button key={node.id} type="button" onClick={()=>{setStartCardsDismissed(true);setPendingNodeFocus({nodeId:node.id,graphPath:safePath})}}><CheckCircle2 size={16}/>最终显示什么 · {node.label}<ChevronLeft size={14}/></button>)}
        {!frozenRefs && <button type="button" onClick={openResourcePanel}><Layers3 size={16}/>我的资源<ChevronLeft size={14}/></button>}
        {pendingCount>0&&!readOnly&&<button type="button" onClick={()=>void prepareTransfer("configure")}>配置导入的资源 · {pendingCount} 项</button>}
      </div><button onClick={()=>setRunDialogOpen(true)} disabled={readOnly || !environment || callerInputReadOnly} title={callerInputReadOnly?"启动输入由课程实践任务提供，运行时只读":undefined}>{callerInputReadOnly?"调用方输入只读":"填写本次运行输入"}</button><fieldset className="wf-node-form" disabled={readOnly}><label>流程说明<textarea value={definition.description} onChange={e=>controller.editDefinition(current=>({...current,description:e.target.value}))}/></label><details><summary>高级设置 · 接口与运行限制</summary><GraphInterfaceFields definition={definition} onChange={controller.editDefinition}/><GraphRuntimeFields persistent={environment?.capabilities.includes("checkpoint")} definition={definition} onChange={controller.editDefinition}/><details><summary>高级接口定义</summary><JsonField<JsonSchema> label="启动输入 Schema" value={definition.inputSchema} onChange={inputSchema=>controller.editDefinition(current=>({...current,inputSchema}))}/><JsonField<JsonSchema> label="图输出 Schema" value={definition.outputSchema} onChange={outputSchema=>controller.editDefinition(current=>({...current,outputSchema}))}/><JsonField<Record<string,Binding>> label="图输出映射" value={definition.outputBindings} validate={validateForm(bindingMapSchema)} onChange={outputBindings=>controller.editDefinition(current=>({...current,outputBindings}))}/></details><JsonField label="运行限制" value={definition.policy} validate={validateForm(executionPolicySchema)} onChange={policy=>rootController.editDefinition(current=>({...current,policy}))}/>{environment?.connectors.map(connector=><button className="wf-text-button" key={connector.ref} onClick={()=>void controller.discover(connector.ref)}>发现 {connector.name} 工具</button>)}</details></fieldset></div>
    <div hidden={tab !== "node"}>{selectedNode ? <><NodePanel key={selectedNode.id+":"+panelReset.index} reveal={panelReset.nodeId===selectedNode.id} node={selectedNode} issue={nodeIssueReason(nodePreflightIssues.get(selectedNode.id))} subgraphNav={nodeSubgraphNav(selectedNode)} readOnly={readOnly} activeTab={nodeTab==="execution"?"runData":"config"} onTabChange={next=>setNodeTab(next==="runData"?"execution":"config")} showRunData={Boolean(currentRunId)} sections={sectionNames(selectedNode.type,nodeSections(selectedNode, "inspector"))} onRename={label=>updateNode({label})} onClose={()=>setInspectorOpen(false)} onLocate={()=>locateNodeOnCanvas(selectedNode.id)} onExpandDebug={()=>openNodeWorkbench("config")} onDuplicate={()=>duplicateNode(selectedNode.id)} onDelete={()=>deleteNode(selectedNode.id)} runData={<NodeRunDataTab selectedStepId={snapshotRun && visibleSteps.some(step => step.stepId === selectedStepId && step.nodeId === selectedNode.id) ? selectedStepId : undefined} definition={projectionRoot.definition} nodeId={selectedNode.id} graphPath={safePath} runId={currentRunId} runStatus={currentRunRecord?.status ?? controller.run?.status} runCreatedAt={snapshotRun?.startedAt ?? currentRunRecord?.createdAt ?? controller.run?.createdAt} runError={failureTarget&&failureTarget.nodeId===selectedNode.id&&JSON.stringify(failureTarget.graphPath)===JSON.stringify(safePath) ? run?.error : undefined} runEnvironment={currentRunRecord?.variableEnvironment ?? controller.run?.variableEnvironment} steps={snapshotRun?.steps ?? (controller.observedRunId ? controller.steps : undefined)} onErrorAction={handleErrorAction}/>}/></>: selectedEdge ? <><h2>连线编辑</h2>{selectedSend ? <p>动态分发 · {definition.nodes.find(node => node.id === selectedEdge.from)?.label} → {definition.nodes.find(node => node.id === selectedEdge.to)?.label}</p> : <><p>调整连接会改变执行路径；显示布局只整理线条。</p>{!readOnly ? <div className="wf-insertion-actions"><button type="button" onClick={() => openInsertion(selectedEdge.id)}><Plus size={14} aria-hidden="true"/>在线上插入步骤</button></div> : null}<label>来源节点<select disabled={readOnly} aria-label="连线来源" value={selectedEdge.from} onChange={event=>{const node=definition.nodes.find(node=>node.id===event.target.value);if(node)connect({source:node.id,sourceHandle:outlets(node)[0],target:selectedEdge.to,targetHandle:"input"},selectedEdge.id);}}>{definition.nodes.filter(node=>outlets(node).length).map(node=><option key={node.id} value={node.id}>{node.label}</option>)}</select></label><label>来源出口<select disabled={readOnly} aria-label="连线出口" value={selectedEdge.outlet} onChange={event=>connect({source:selectedEdge.from,sourceHandle:event.target.value,target:selectedEdge.to,targetHandle:"input"},selectedEdge.id)}>{outlets(definition.nodes.find(node=>node.id===selectedEdge.from)!).map(outlet=><option key={outlet} value={outlet}>{transitionLabel(definition.nodes.find(node=>node.id===selectedEdge.from), outlet)}</option>)}</select></label><label>目标节点<select disabled={readOnly} aria-label="连线目标" value={selectedEdge.to} onChange={event=>connect({source:selectedEdge.from,sourceHandle:selectedEdge.outlet,target:event.target.value,targetHandle:"input"},selectedEdge.id)}>{definition.nodes.filter(node=>node.type!=="core.start").map(node=><option key={node.id} value={node.id}>{node.label}</option>)}</select></label></>}<h3>显示布局（不改变执行）</h3>
      <small>选中连线后，可在画布上拖动两端的布局手柄。</small>
      {!readOnly && selectedEdge.id !== sendTargetEdgeId(selectedEdge.from) ? <button type="button" onClick={() => openInsertion(selectedEdge.id)}>在此连线插入步骤</button> : null}
      {(["source", "target"] as const).map(end => {
        const placement = displayedPortPlacement(selectedEdge, end);
        return <fieldset key={end} disabled={readOnly}>
          <legend>{end === "source" ? "来源显示端口" : "目标显示端口"}</legend>
          <label>节点侧边<select aria-label={`${end} 端口侧边`} value={placement.side} onChange={event => setEdgeAnchor(selectedEdge.id, end, { ...placement, side: event.target.value as WorkflowPortPlacement["side"] })}>
            <option value="left">左</option><option value="right">右</option><option value="top">上</option><option value="bottom">下</option>
          </select></label>
          <label>端口位置<input aria-label={`${end} 端口位置`} type="range" min={0} max={1} step={0.01} value={placement.offset} onChange={event => setEdgeAnchor(selectedEdge.id, end, { ...placement, offset: Number(event.target.value) }, `port-${selectedEdge.id}-${end}`)} /></label>
        </fieldset>;
      })}
      <button disabled={readOnly} onClick={() => setRouting(selectedEdge.id, { version: 1, mode: "auto" })}>恢复自动走线</button>
      <button disabled={readOnly} onClick={() => removeEdge(selectedEdge.id)}>删除此连线</button></> : <p>选择画布中的节点或连线查看配置。</p>}</div>
    <div hidden={tab !== "state"}><StatePanel definition={displayedDefinition} onChange={controller.editDefinition} readOnly={readOnly} latestValues={safePath.length===0?(panelRun?.finalState ?? panelRun?.output):undefined} runStatus={panelRun?.status} runCreatedAt={panelRun?.createdAt} runStartedAt={panelRun?.startedAt} runFinishedAt={panelRun?.finishedAt} runEnvironment={panelRun?.variableEnvironment} onLocateNode={id => { setSelection(id); setEdgeSelection(null); showTab("node"); void graphRef.current?.fitView({ nodes: [{ id }], minZoom: .9, maxZoom: 1, duration: 250 }); }}/></div>
    <div hidden={tab !== "run"} className="wf-run-page">
      <RunDetailsPanel key={resultId} enabled={feedback && viewOpen} page={resultPage} select={setResultPage} close={()=>setInspectorOpen(false)}>
      {feedback && viewOpen && tools.notice}
      {reviewPage && record && <AdvicePanel identity={record.runId}
        definition={saved?.document.definition??runTabDefinition} status={record.status}
        steps={saved?.steps??controller.steps} output={record.output} error={presentedRunError?.title}
        locate={id=>{
          if(executionView){setSnapshotFocus(id);setSnapshotPath([]);setInspectorOpen(false);return}
          if(displayedDefinition.nodes.some(n=>n.id===id))setPendingNodeFocus({nodeId:id,graphPath:safePath});
          else inspectResult("steps");
        }}/>}
      {retained && stepsPage && <FeedbackSteps steps={retained.snapshot.steps} definition={retained.snapshot.document.definition}/>}
      {retained && outcome}
      <div hidden={!!retained}>
      <div hidden={reviewPage || stepsPage}>
      {presentedRunError ? <ExecutionErrorCard error={{...presentedRunError,
        actions: presentedRunError.actions.filter(action => action.hint !== "run" || !terminal)}}
        onAction={handleErrorAction}/> : null}</div>
      <section aria-label="启动输入摘要" hidden={terminal}><h3>启动输入</h3><InputReuseOmissions fields={inputReuseOmissions} onClose={()=>setInputReuseOmissions([])}/><p className="wf-field-note">{callerInputReadOnly?"启动输入由课程实践任务提供，运行时只读；当前页面保持调用方提供的输入。":browserWorkflow?"启动输入在运行时填写，不随工作流定义保存。点击顶部“运行”填写。":"启动输入不会随工作流定义保存。"}</p>{callerInputReadOnly?null:<button type="button" onClick={()=>setRunDialogOpen(true)} disabled={readOnly || !environment}>查看/编辑启动输入</button>}{browserWorkflow && run && !callerInputReadOnly
      ? run.inputReuse ? <RunInputSnapshot run={run} currentRevision={definition.revision}/> : <p role="status">正在读取本次运行的启动输入…</p>
      : <details><summary>{callerInputReadOnly?"查看调用方启动输入":"查看当前启动输入"}</summary><pre>{JSON.stringify(controller.input,null,2)}</pre></details>}</section>
      <div hidden={reviewPage || stepsPage}><ModelStreamFeed definition={runTabDefinition} events={controller.events} steps={controller.steps}/>{hasSubgraphHistory ? <SubgraphInvocationHistory definition={runTabDefinition} steps={rootController.steps} referenceSnapshot={runReferences} referenceLoading={runReferencesLoading} onSelect={group=>{setSelectedSubgraphInvocation(group.key);setSelectedInterruptId(null);}} onOpenPath={(path,nodeId)=>{setViewingRun(true);if(JSON.stringify(path)!==JSON.stringify(safePath))navigateGraph(path,{context:"history"});setSelection(nodeId??path[path.length-1]??null);setEdgeSelection(null);setNodeTab("execution");showTab("node");setBubblesOpen(true);}} onOpenWorkflow={id=>{window.open(`/works/${id}`,"_blank","noopener,noreferrer");}}/> : null}{showSessionTools ? <ThreadRecoveryPanel run={run} thread={controller.currentThread} historyExpired={controller.historyExpired} error={controller.threadsError} onLocate={locateResponse} resumeBlocked={executionBlocked} onRecover={()=>{if(controller.currentThread)void controller.resumeThread(controller.currentThread,{});}}/> : null}</div><div>{controller.submitUnknown&&browserWorkflow?<><p>确认会沿用原请求的修订、输入、环境和实践任务上下文；当前页面的新输入或实践任务不会替换原提交。</p><button disabled={controller.busy} onClick={()=>void controller.confirmSubmission()}>确认原提交状态</button></>:null}{run?<><div hidden={reviewPage || stepsPage}><div className="wf-run-summary" role="status"><div hidden={terminal}><div className="wf-run-status-line"><strong>{observationStatus}</strong><span>{controller.runOrigin === "history" ? "所选历史记录" : "本次执行"} · 流程版本 {run.revision}{run.variableEnvironment ? ` · 变量环境 ${run.variableEnvironment}` : ""}</span></div></div>{expectsFrozenReferences ? <p className="wf-run-reference-summary" role="status">{runReferencesLoading ? "正在读取本 Run 的固定引用冻结快照…" : referencesUnavailable ? "本 Run 的固定引用冻结快照缺失，目标历史只读画布不可用；不会改用目标当前最新版本。" : `本 Run 冻结了 ${frozenReferenceCount} 个固定引用目标；目标按运行时版本显示，不跟随当前最新版本。`}</p> : null}<RunWaitNotice run={run}/>{run.continuationRunId?<button onClick={()=>void controller.operation(async()=>controller.selectRun(await workflowApiV2.run(run.continuationRunId!)))}>查看继续后的运行</button>:null}<RunEffectNotice run={run} events={controller.events} complete={controller.observationComplete}/>{!terminal && run.inputReuse&&(!browserWorkflow||callerInputReadOnly)?<RunInputSnapshot run={run} currentRevision={definition.revision} readOnly={callerInputReadOnly}/>:null}{failureTarget && !presentedRunError?.actions.some(action => action.hint === "node") ? <button onClick={locateFailure}>{failureTarget.beforeExecution ? "定位输入准备错误" : "定位失败步骤"}：{failureTarget.label} · 执行序号 {failureTarget.invocation}</button> : null}{!terminal && copyFeedback?.runId===run.runId?<p role={copyFeedback.failed?"alert":"status"} className="wf-copy-feedback">{copyFeedback.message}</p>:null}</div>{run.status==="failed" || run.status==="cancelled" ? <RunToolActivity run={run} events={controller.events} complete={controller.observationComplete} steps={controller.steps} revealResults/> : null}{run.error&&run.status==="cancelled"?<section role="status"><strong>运行已由用户取消</strong><p>后续节点已停止调度；未正常完成的步骤会标记为已取消。</p><details><summary>取消详情</summary>{run.error.code} · {run.error.message}</details></section>:null}{run.status==="failed"&&run.error?.code==="WAIT_EXPIRED"?<section className="wf-wait-expired" role="status"><strong>等待已到期</strong><p>超过回应截止时间仍未收到回应，本次运行已结束，不能继续此等待。可返回流程编辑后重新运行；此前完成的步骤不会因到期撤回。</p><details><summary>到期技术详情</summary><code>WAIT_EXPIRED</code></details></section>:null}{run.error?.effect&&run.error.effect!=='none'?<p className="wf-external-effect">外部操作可能已发生，请核对后再运行。</p>:null}{!terminal && <div><h3>{run.status==="failed"&&run.error?.code==="WAIT_EXPIRED"?"到期时流程数据":run.status==="success"?"最终输出":run.status==="waiting"?"暂停时流程数据":run.status==="continued"?"移交时流程数据":run.status==="failed"||run.status==="cancelled"?"停止时流程数据":"当前流程数据"}</h3><div className="wf-readable-output">{resultLoading ? <p role="status">正在读取运行结果…</p> : finalResult ? <FinalRunResult result={finalResult}/> : null}</div>
    <button disabled={resultLoading} onClick={()=>void copyReadableResult()}>复制可读结果</button>
    {run.status !== "success" || run.output !== undefined ? <details><summary>{run.status==="success"?"原始输出 JSON":"技术详情（原始流程数据）"}</summary><pre>{JSON.stringify(run.output??run.finalState??null,null,2)}</pre></details> : null}
    </div>}
    </div>
    {outcome}
    {stepsPage && controller.evaluations.find(e=>e.mode==="rules")?.report?.dimensions.map(check=>
      check.status==="passed"?null:<p key={check.key} role="status">{check.label} · {check.reason}</p>)}

    <div hidden={feedback && !stepsPage}>{run.status!=="failed" && run.status!=="cancelled" ? <RunToolActivity run={run} events={controller.events} complete={controller.observationComplete} steps={controller.steps}/> : null}<section aria-label="执行策略摘要">{visibleSteps.filter(step=>executionPolicySummary(controller.events,step.stepId)).map(step=><p key={step.stepId}>{definition.nodes.find(node=>node.id===step.nodeId)?.label??step.nodeId}：{executionPolicySummary(controller.events,step.stepId)}</p>)}</section><FeedbackSteps steps={visibleSteps} definition={runTabDefinition} onLocate={step=>{if(displayedDefinition.nodes.some(n=>n.id===step.nodeId)){locateNodeOnCanvas(step.nodeId);openExecution(step.nodeId,step.stepId)}}}/><details><summary>事件轨迹（{controller.events.length}）</summary><ol className="wf-v2-events">{controller.events.map(event=><li key={event.eventId}>#{event.seq} {event.type} {event.nodeId}<details><summary>查看数据</summary><pre>{JSON.stringify(event.payload,null,2)}</pre></details></li>)}</ol></details></div></>:controller.historyExpired?(controller.currentThread?null:<p>所选运行的早期日志已清理；此执行已继续，请从运行历史选择当前执行。</p>):<p>{controller.submitUnknown ? "原请求可能已被接受，当前状态待确认；请确认原提交，不要重复运行。" : controller.runPreparationStage === "preflight" ? "正在校验本次提交，运行尚未创建。" : controller.runPreparationStage === "save" ? "正在保存本次提交，保存成功后才会启动运行。" : controller.runPreparationStage === "submit" ? "正在提交运行，请等待结果，避免重复执行。" : controller.awaitingRunRecord ? (onAssignmentRun?"已发起运行，正在读取执行状态。":"运行已提交，正在读取实际状态。") : controller.runPreparationFailure === "preflight" ? "上次运行未启动：预检未通过，请查看上方具体原因。输入草稿已保留。" : controller.runPreparationFailure === "save" ? "上次运行未启动：工作流未能保存，请处理上方错误后重试。编辑与输入草稿已保留。" : controller.runPreparationFailure === "submit" ? "上次运行未启动：提交已被拒绝，请处理上方提示后重试。输入草稿已保留。" : "点击顶部“运行”填写启动输入并开始执行。"}</p>}</div>
    </div></RunDetailsPanel></div>{visibleDiagnostics.length?<section className="wf-v2-diagnostics"><h3>需要修正的问题</h3>{visibleDiagnostics.map((item,index)=>{const text=diagnosticText(item,definition);return <div key={`${item.code}-${index}`}><button onClick={()=>locateDiagnostic(item)}><strong>{text.location}：{text.title}</strong><span>{text.advice}</span></button><details><summary>技术详情</summary><code>{item.code}</code><p>{item.message}</p><small>{item.pointer} · {item.requestId}</small></details></div>;})}</section>:null}</div></aside><WorkflowRunHistory runs={rootController.history} observed={rootController.run} selectedId={executionView ? run?.runId : undefined} open={historyOpen} onOpen={openHistoryRun} onClose={closeHistoryList}/>{snapshotControls?.panel}</div></ReactFlowProvider>
    {debugOpen&&selectedNode?<NodeDebugDialog open definition={displayedDefinition} node={selectedNode} graphPath={safePath} environmentRef={controller.environmentRef} environmentSchema={environmentSchema} producers={flowProducers} sections={sectionNames(selectedNode.type,nodeSections(selectedNode, "workbench").filter(section => section.id !== "test"))} readOnly={readOnly} initialFocus={debugFocus} runId={currentRunId} runStatus={currentRunRecord?.status ?? controller.run?.status} runCreatedAt={snapshotRun?.startedAt ?? currentRunRecord?.createdAt ?? controller.run?.createdAt} steps={snapshotRun?.steps ?? (controller.observedRunId ? controller.steps : undefined)} runInput={workbenchTestInput} runState={run?.finalState} history={controller.history} onSelectRun={record=>{controller.selectRun(record);setViewingRun(true);}} onUseBinding={binding=>dropWorkbenchBinding(null,binding)} useBindingHint={workbenchBindingHint(selectedNode)} variableEnvironmentId={variableEnvironmentId ?? undefined} toolMayWrite={selectedNodeTool?.declaredReadOnly !== true || selectedNodeTool.declaredDestructive === true} testUnavailable={executionBlocked} testBlockReason={!resourcesReady ? (controller.toolsError ? "工具目录加载失败，请重试加载后再测试节点。" : "正在加载资源与工具目录，完成后即可测试节点。") : nodeIssueReason(nodePreflightIssues.get(selectedNode.id))} onClose={()=>{setOutputAddNode(null);setDebugOpen(false)}}/>:null}
    {resourcePanelOpen?<ResourcePanel definition={rootController.definition} environment={activeEnvironment} tools={controller.tools} variableConfiguration={variableConfiguration} variableValues={activeVariableValues} locked={readOnly} onClose={()=>setResourcePanelOpen(false)} onExpand={next=>{setResourcePanelOpen(false);openResourceCenter(next);}} onFocusNode={browserWorkflow ? usage=>{setResourcePanelOpen(false);locateReferenceUsage(usage)} : undefined} onFocusTool={browserWorkflow ? editToolResource : undefined} onEdit={target=>openResourceEditor(target)}/>:null}
    {resourceEditor?<ResourceEditor environmentRef={controller.environmentRef} target={resourceEditor.target} onClose={()=>setResourceEditor(null)} onSaved={(ref,version,content)=>{resourceEditor.onSaved?.(ref,version,content);setResourceEditor(null);}}/>:null}
    {resourceCenter?.open?<ResourceCenterDialog open definition={rootController.definition} environment={activeEnvironment} environmentRef={controller.environmentRef} environmentLoading={controller.initialLoadStatus==="loading"} environmentError={controller.initialLoadStatus==="failed"?controller.environmentError:""} onRetryEnvironment={()=>void controller.refreshEnvironments()} initialSection={resourceCenter.initialSection} notice={resourceNotice} onConfigurationSaved={setVariableConfiguration} intent={resourceCenter.intent} focusTool={resourceCenter.focusTool} onReplaceTools={readOnly ? undefined : changes => rootController.editDefinition(current => applyConnectionUpdates(current,changes))} onClose={()=>setResourceCenter(null)} onResourcesChanged={()=>{
      setRunBlockedIssues(current=>current.filter(issue=>!blockedMcp(issue)));
      setPreflightIssues(current=>current.filter(issue=>!blockedMcp(issue)));
      void controller.refreshEnvironmentResources();refreshExtensions();
    }} onOpenReference={row => {
      setResourceCenter(null);
      if (row.workflowId !== rootController.definition.workflowId) { onOpen(row.workflowId); return; }
      returnToCanvas();
      const path = row.graphPath ?? [];
      setGraphPath(path);
      if (row.nodeId === GRAPH_OUTPUT_NODE_ID) { setSelection(null); setEdgeSelection(null); showTab("graph"); return; }
      setPendingNodeFocus({ graphPath: path, nodeId: row.nodeId });
    }}/>:null}
    {toolChoice ? <WorkflowDialog title="选择要绑定的工具" onClose={() => setToolChoice(null)}>
      {toolChoice.tools.map(tool => <button type="button" key={tool.ref} onClick={() => toolChoice.apply(tool)}>{tool.name}</button>)}
    </WorkflowDialog> : null}
    {activeDialog&&activeDialog!=='archive'?<WorkflowDialog title={activeDialog==='versions'?'版本与恢复':activeDialog==='rerun'?'新建一次运行':activeDialog==='run'?'保存并运行':activeDialog==='leave'?'离开前保存':activeDialog==='template'?'选择起步流程':activeDialog==='preflight'?'运行前检查':activeDialog==='conflict'?'保存冲突':'归档工作流'} className={activeDialog==='leave'?'wf-leave-dialog':''} error={controller.error} onClose={closeDialog} showClose={activeDialog!=='run'&&activeDialog!=='rerun'&&activeDialog!=='preflight'}>{activeDialog==='rerun'?<><p>将使用当前工作流和当前输入创建新的运行，重新执行全部节点。历史输入不会自动带入，也不会续跑所选记录。</p>{run ? <p role="alert">{externalEffectNotice(run,controller.events,controller.observationComplete) || (definitionHasExternalWriteTools(rootController.definition, controller.tools) ? "这个流程会向外部服务发送数据，重新运行会再次发送。" : "请确认当前输入；这是一次独立的新运行。")}</p> : null}{controller.dirty ? <p>当前修改会先保存；保存失败不会启动运行。</p> : null}<button disabled={controller.busy} onClick={()=>{if(!browserWorkflow||blockReferenceMutation("run"))return;setDialog(null);void controller.startRun(true);}}>{controller.dirty ? "保存当前修改并新建运行" : "确认新建运行"}</button></>:activeDialog==='run'?<><p>当前有未保存修改。保存成功后运行本次输入；取消会保留草稿。</p><button onClick={()=>{if(!browserWorkflow||blockReferenceMutation("run"))return;setDialog(null);void controller.startRun(true);}}>保存并运行当前修改</button></>:activeDialog==='leave'?<><p>工作流修改尚未完成。临时调用参数不会随作品保存。本机文件由当前浏览器单独管理。</p><button onClick={()=>{if(blockReferenceMutation("save"))return;void controller.saveDocument().then(result=>{if(result)finishLeave();});}}>保存工作流并离开</button><button onClick={()=>{controller.discard();finishLeave();}}>放弃修改并离开</button><button onClick={closeDialog}>继续编辑</button></>:activeDialog==='template'?<><p>选择一个起步流程，节点、流程数据、参数绑定和提示词会自动放好；可先修改再运行。</p>{starterLoading?<p role="status">正在加载起步模板…</p>:starterError?<div role="alert"><p>起步模板暂时无法加载：{starterError}</p><button type="button" onClick={()=>setStarterRetry(value=>value+1)}>重新加载</button></div>:<div className="wf-dialog-start-list">{starterTemplates.map(template=><button key={template.workflowId} onClick={()=>void applyStarterTemplate(template)}><strong>{template.name}</strong><small>{template.description}</small></button>)}</div>}</>:activeDialog==='preflight'?<><p>{preflightIssues.length} 项需要在运行前处理。每一项都可以直接定位到对应节点或字段。</p><div className="wf-preflight-list">{preflightIssues.map(issue=><button key={issue.id} onClick={()=>locatePreflightIssue(issue)}><strong>{issue.title}</strong><small>{issue.detail}</small></button>)}</div></>:activeDialog==='versions'?<><p>旧定义只读预览。恢复会创建新修订，保留所有已有运行记录。</p>{revisions.map(revision=><button key={revision.revision} onClick={()=>void controller.operation(async()=>setSnapshot(await workflowApiV2.get(definition.workflowId,revision.revision)))}>修订 {revision.revision} · {revision.name} · {new Date(revision.createdAt).toLocaleString()}</button>)}</>:activeDialog==='conflict'?<><p>服务器版本已变化，本地草稿完整保留。可查看服务器版本比较；重新加载前请确认放弃本地修改。</p><button onClick={()=>void controller.operation(async()=>setSnapshot(await workflowApiV2.get(definition.workflowId)))}>查看服务器版本</button><button onClick={()=>{setDialog(null);setPendingConfirm({title:"重新加载？",message:"重新加载将放弃本地草稿和临时输入，是否继续？",confirmLabel:"重新加载",danger:true,onConfirm:()=>location.reload()});}}>重新加载</button></>:null}<button onClick={closeDialog}>取消</button></WorkflowDialog>:null}
    {pendingConfirm ? <ConfirmDialog title={pendingConfirm.title} confirmLabel={pendingConfirm.confirmLabel} danger={pendingConfirm.danger} onCancel={() => setPendingConfirm(null)} onConfirm={() => { const action = pendingConfirm.onConfirm; setPendingConfirm(null); action(); }}>
      <p>{pendingConfirm.message}</p>
    </ConfirmDialog> : null}
    {runDialogOpen && !readOnly && !callerInputReadOnly && !activeDialog && !snapshot ? <RunPreparationDialog key={controller.inputResetVersion} draftId={runInputDraftId} fileScope={browserWorkflow && reusedRunRevision === null ? rootController.definition.workflowId : undefined} schema={rootController.definition.inputSchema} fileBytesLimit={browserWorkflow ? rootController.definition.policy.maxInputBytes : undefined} value={controller.input} onChange={controller.setInput} onInvalid={controller.setInputInvalid} consent={runPlan} busy={controller.busy||!!localApi&&!runPlan} dirty={controller.dirty} inputInvalid={controller.inputInvalid} issues={preflightIssues} reuseNotice={reusedRunRevision === null ? undefined : runRevisionNotice(reusedRunRevision, definition.revision)} omissions={reusedRunRevision === null ? undefined : inputReuseOmissions} confirmOutbound={!!runNotice} warning={executionBlocked || runNotice || (run && ["success","failed","cancelled","continued"].includes(run.status) && definitionHasExternalWriteTools(rootController.definition, controller.tools) ? "这个流程会向外部服务发送数据，重新运行会再次发送。" : undefined)} focusErrorRequest={inputFocusRequest} focusPointer={inputFocusPointer} onCancel={()=>{setRunDialogOpen(false);setPreflightIssues([]);setReusedRunRevision(null);}} onRun={browserWorkflow ? startRunFromDialog : undefined} onIssue={locatePreflightIssue} hasRun={Boolean(run)}/> : null}
    {snapshot?<WorkflowDialog title={`修订 ${snapshot.definition.revision} 只读预览`} error={controller.error} onClose={()=>setSnapshot(null)}><h2>{snapshot.definition.name} · 修订 {snapshot.definition.revision}</h2><p>当前草稿不会被此预览替换。节点 {snapshot.definition.nodes.length} / 连线 {snapshot.definition.transitions.length}</p><SnapshotCanvas key={`${snapshot.definition.workflowId}:${snapshot.definition.revision}`} snapshot={snapshot} focusedNode={snapshotFocus} focusedPath={snapshotFocus?snapshotPath:undefined}/>{failureTarget && snapshotFocus === failureTarget.nodeId && snapshot.definition.workflowId === run?.workflowId && snapshot.definition.revision === run.revision ? <section aria-label="执行错误位置"><h3>{failureTarget.label} · 执行序号 {failureTarget.invocation}</h3><p>{failureTarget.beforeExecution ? "此节点在读取或校验输入时停止，尚未执行；没有创建该节点的执行步骤。" : "此处展示失败步骤对应的执行修订。"}</p>{failureTarget.pointer ? <p>需检查的配置：{failureTarget.pointer.split("/").slice(3).map(token => token.replace(/~1/g,"/").replace(/~0/g,"~")).map(token => token === "inputs" ? "输入绑定" : token === "arguments" ? "工具参数" : token).join(" / ")}</p> : null}{run.revision === definition.revision && !controller.definitionDirty ? <button onClick={editFailedInput}>编辑当前节点输入</button> : <p>当前工作流已修改，请返回编辑后核对；此快照保持只读。</p>}</section> : null}<details><summary>定义差异与结构详情</summary><p>当前名称：{definition.name}；预览名称：{snapshot.definition.name}</p><p>当前节点：{definition.nodes.map(node=>node.label).join('、')}</p><p>预览节点：{snapshot.definition.nodes.map(node=>node.label).join('、')}</p><pre>{JSON.stringify(snapshot.definition,null,2)}</pre></details>{dialog==='versions'?<button onClick={()=>void restore()}>恢复此版本为新修订</button>:null}<button onClick={()=>{setSnapshot(null);setDialog(null);}}>返回当前工作流</button></WorkflowDialog>:null}
    {referencePicker ? <WorkflowReferencePicker
      currentWorkflowId={rootController.definition.workflowId}
      target={referencePickerTarget ? { workflowId: referencePickerTarget.workflowId, revision: referencePickerTarget.revision, environmentRef: referencePickerTarget.environmentRef } : undefined}
      inputs={referencePickerNode?.inputs ?? {}}
      writes={referencePickerNode?.writes ?? {}}
      inputSchema={definition.inputSchema}
      stateSchema={definition.state.schema}
      environments={controller.environments}
      defaultEnvironmentRef={controller.environmentRef}
      mode={referencePicker.mode}
      onApply={applyReferenceSelection}
      onClose={() => setReferencePicker(null)}
    /> : null}
    {referenceUpgrade && referenceUpgradeNode && referenceUpgradeTarget ? <WorkflowReferenceUpgradeDialog
      workflowId={referenceUpgradeTarget.workflowId}
      workflowName={referenceNameFor(referenceUpgradeNode)}
      currentRevision={referenceUpgradeTarget.revision}
      currentEnvironmentRef={referenceUpgradeTarget.environmentRef}
      initialRevision={referenceUpgrade.initialRevision}
      initialEnvironmentRef={referenceUpgrade.environmentRef}
      environments={controller.environments}
      parentInputSchema={definition.inputSchema}
      parentStateSchema={definition.state.schema}
      inputs={referenceUpgradeNode.inputs}
      writes={referenceUpgradeNode.writes}
      onClose={() => setReferenceUpgrade(null)}
      onChangeTarget={() => { const nodeId = referenceUpgrade.nodeId; setReferenceUpgrade(null); setReferencePicker({ mode: "edit", nodeId }); }}
      onApply={applyReferenceUpgrade}
    /> : null}
    {activeDialog === "archive" ? <WorkflowArchiveDialog
      workflowId={rootController.definition.workflowId}
      workflowName={workflowName}
      revision={rootController.definition.revision}
      onClose={() => setDialog(null)}
      onArchived={onBack}
      onOpenWorkflow={id => { setDialog(null); onOpen(id); }}
    /> : null}
    {referenceTarget && !snapshotRun ? <WorkflowReferenceTarget frozenRefs={frozenRefs} key={referenceOverlayKey(referenceTarget)} request={referenceTarget} ownerId={ownerId} assistantProposal={assistantProposal} onDirtyChange={dirty => { referenceTargetDirty.current = dirty; }} onClose={() => {
      const target = referenceTarget;
      if (!frozenRefs && closeReferenceHistory(referenceOverlayKey(target))) return;
      setReferenceTarget(null);
      refreshReferenceDocument(target.workflowId, target.revision);
    }} /> : null}
  </main></JsonDraftProvider>;
}
