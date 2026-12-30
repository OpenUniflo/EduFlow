import {browserTemplatePackage} from "./browserTemplatePackage";
import {sameWorkflowLaunch} from "@/shared/learning/workflowLaunch";
import { portableFiles } from "../domain/v2/files";
import { ApprovalMismatch } from "./runConsent";
import { checkMcpBindings } from "./mcpVerification";
import { McpRun } from "./mcpRun";
import {operationError} from "./browserRecovery";
import { describeTools, withHints } from "./portableTools";
import { bindPackage, maxPackageBytes, packageDocuments, portablePackage, remapDocuments, type PackChoice, type WorkflowPackage } from "../domain/v2/workflowPackage";
import {teachingPack} from "../domain/v2/teachingPack";
import {operateFile, pinFiles} from "./workflowFiles";
import { BrowserStepTrace, browserStepEvents, type BrowserStep } from "./browserStepTrace";
import { createEditorV2 } from "../domain/v2/factory";
import { apiRequest as sharedApiRequest, ApiRequestError } from "@/shared/api/apiClient";
import { supabaseClient } from "@/shared/api/supabaseClient";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { readBrowserModelEnvironment, resolveBrowserWorkflowModels } from "@/shared/browser/modelClient";
import { providerKey, type BrowserModelBinding } from "@/shared/browser/modelProviderStore";
import { WorkflowApiV2, type WorkflowNodeTestInput, type WorkflowNodeTestResult } from "../repository/v2/WorkflowApiV2";
import type {
  EditorDocumentV2, JsonValue, TransformOperations, WorkflowCompileResult, WorkflowConfiguration, WorkflowDefinitionV2,
  WorkflowDocumentV2, WorkflowEnvironment, WorkflowEvaluation, WorkflowEvaluationConfig, WorkflowLaunchContext, WorkflowLibraryQuery, WorkflowRunV2,
  WorkflowExecutionError, WorkflowReferenceBlock, WorkflowReferenceItem, WorkflowSummaryV2, WorkflowTemplateBinding, WorkflowThreadV2, WorkflowTool,
} from "../domain/v2/types";
import { browserWorkflowCapabilities, checkpointNamespace, validateBrowserAnswer, type BrowserCheckpoint, type BrowserMemoryRequest, type BrowserWorkflowVisit } from "./executeBrowserWorkflow";
import { workflowReferenceInNode, fixedReferenceIssue, MAX_WORKFLOW_REFERENCE_DEPTH, workflowReferenceUsages } from "../domain/v2/workflowReferences";
import { applyCapabilityBindings, templateToolCompatible, unresolvedCapabilities, type CapabilityBinding } from "../domain/v2/connectionReferences";
import { readBrowserMcpMarket } from "./browserMcpCatalog";
import { approvalEpoch, browserToolConnections, browserToolCredentialValues, browserToolUrl, runBrowserTool } from "./browserTools";

import type { BrowserToolConnection, BrowserToolRequest } from "./browserToolTypes";
import { graphAtRevision, type RunReferenceSnapshot } from "../domain/v2/runReferences";
import { browserRunInput, containsBrowserRunSecret } from "./browserRunInput";
import { browserRunEvaluation } from "./browserRunEvaluation";
import canonicalize from "canonicalize";
import {
  workflowDocumentIdentity, browserDraftEndpoint, fixedDrafts, publicConnectionUsages, syncedDraftDocument, validateDraftDependencies,
  type BrowserCloudDraft, type BrowserSyncedDocument,
} from "../domain/v2/browserDraftDependencies";
import { publicHttpConnectionSchema, publicHttpTool } from "../domain/v2/publicHttpConnections";
import { publicMcpConnectionSchema, publicMcpTools } from "../domain/v2/publicMcpConnections";
import { syncedBrowserConnectionSchema, syncedBrowserTools, syncableBrowserUrl, type SyncedBrowserConnection } from "../domain/v2/syncedBrowserConnections";

import { draftMetadata, baseline, replaceHead, sameHead, syncAction, type LocalDocument, type SyncConflict, type SyncMode, type SyncPreference, type SyncResult } from "./browserDraftSync";
type LocalRun = { run: WorkflowRunV2; snapshot: WorkflowDocumentV2; steps: BrowserStep[]; input: JsonValue; key: string;
  inputReuse?: WorkflowRunV2["inputReuse"]; evaluationConfig?: WorkflowEvaluationConfig; evaluations?: WorkflowEvaluation[];
  definitions?: Record<string, WorkflowDefinitionV2>; environment?: Record<string, JsonValue>; checkpoint?: BrowserCheckpoint; waitExpiresAt?: string };
export type AccountData = {
  removedWorkflows?: string[];
  documents: Record<string, LocalDocument>; runs: Record<string, LocalRun>;
  configuration?: WorkflowConfiguration; evaluationConfigs?: Record<string, WorkflowEvaluationConfig>; publicConnections?: BrowserToolConnection[];
};

const empty = (): AccountData => ({ documents: {}, runs: {} });
const area = "workflows";
const requestError = (status: number, code: string, message: string) => new ApiRequestError(code, message, status);

async function owner() {
  const { data } = await supabaseClient.auth.getSession();
  if (!data.session?.user.id) throw requestError(401, "UNAUTHORIZED", "请重新登录。");
  return data.session.user.id;
}

async function read(account:string) {
  const data=await readAccountData<AccountData>(account,area)??empty();
  if(!data.evaluationConfigs&&!Object.values(data.runs).some(x=>x.evaluations||x.evaluationConfig))return data;
  return update(account,current=>{
    const cleaned={...current,runs:{...current.runs}};
    delete cleaned.evaluationConfigs;
    for(const [id,row] of Object.entries(cleaned.runs)){
      if(!row.evaluationConfig&&!row.evaluations)continue;
      const next={...row};
      delete next.evaluationConfig;
      delete next.evaluations;
      cleaned.runs[id]=next;
    }
    return cleaned;
  });
}
async function update(account: string, change: (data: AccountData) => AccountData) {
  return updateAccountData<AccountData>(account, area, (current) => change(current ?? empty()));
}
const timestamp = () => new Date().toISOString();

const objectSchema = (properties: Record<string, JsonValue>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false } as const);
const value = objectSchema({ value: {} });
const operations: TransformOperations = {
  "core.identity": { label:"原样传递", inputSchema: value, outputSchema: value },
  "core.add": { label:"数字相加", inputSchema: objectSchema({ left: { type: "number" }, right: { type: "number" } }), outputSchema: value },
  "core.concat": { label:"拼接文本", inputSchema: objectSchema({ values: { type: "array", items: { type: "string" } }, separator: { type: "string" } }, ["values"]), outputSchema: value },
  "core.record": { label:"组合字段", inputSchema: { type: "object" }, outputSchema: { type: "object" } },
  "core.firstDefined": { label:"取第一个有效值", inputSchema: objectSchema({ first: {}, second: {} }), outputSchema: value },
  "core.decodeObject": { label:"解析 JSON 对象", inputSchema: objectSchema({ value: { type: "string" } }), outputSchema: { type: "object" } },
  "core.message": { label:"生成消息", inputSchema: objectSchema({ text:{type:"string"},role:{type:"string",enum:["system","user"]} },["text"]),outputSchema:objectSchema({messages:{type:"array"}}) },
  "core.reopenTextFields": { label:"重新填写文本字段", inputSchema: objectSchema({ values:{type:"object"}, fields:{type:"array",items:{type:"string"}}, fieldMap:{type:"object"} }), outputSchema:objectSchema({values:{type:"object"}}) },
};

function summarize(entry: LocalDocument): WorkflowSummaryV2 {
  const { definition, archived } = entry.document;
  return { workflowId: definition.workflowId, name: definition.name, description: definition.description, revision: definition.revision,
    archived, nodeCount: definition.nodes.length, ...draftMetadata(entry), nodes: definition.nodes.map(({ id, label, type }) => ({ id, label, type })) };
}

type SubmittedWork = { ownerId: string; document: WorkflowDocumentV2; references: WorkflowDefinitionV2[]; updatedAt: string };

function restoredDocument(document: WorkflowDocumentV2): WorkflowDocumentV2 {
  const { definition, editor } = document;
  return { ...document, editor: {
    ...editor, workflowId: definition.workflowId, definitionRevision: definition.revision,
    editorRevision: editor.editorRevision ?? 1,
  } };
}

// Reconstruct an editable local work once. The submitted evidence remains in its own store.
function restoreSubmittedWork(data: AccountData, submitted: SubmittedWork): AccountData {
  const id = submitted.document.definition.workflowId;
  if (Object.prototype.hasOwnProperty.call(data.documents, id)) return data;
  const documents = { ...data.documents };
  const stamp = submitted.updatedAt;
  const missing = (workflowId: string) => data.removedWorkflows?.includes(workflowId) || Object.prototype.hasOwnProperty.call(Object.prototype, workflowId);
  if (missing(id)) throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
  const definitions = new Map(submitted.references.map(ref => [ref.workflowId + "@" + ref.revision, ref]));
  const required = workflowReferenceUsages(submitted.document.definition);
  for (const usage of required) {
    const key = usage.workflowId + "@" + usage.revision;
    const definition = definitions.get(key);
    if (!definition) continue;
    definitions.delete(key);
    required.push(...workflowReferenceUsages(definition));
    const childId = definition.workflowId;
    if (childId === id || missing(childId)) continue;
    const document = { definition, editor: createEditorV2(definition) };
    const existing = documents[childId];
    if (!existing) {
      documents[childId] = { document, updatedAt: stamp, createdAt: stamp };
    } else if (!savedDocument({ ...data, documents }, childId, definition.revision)) {
      documents[childId] = { ...existing, previous: [...existing.previous ?? [], document] };
    }
  }
  documents[id] = { document: restoredDocument(submitted.document), updatedAt: stamp, createdAt: stamp };
  return { ...data, documents };
}

export function bindBrowserWorkflowModel(definition: WorkflowDefinitionV2, model: BrowserModelBinding | undefined): WorkflowDefinitionV2 {
  if (!model) return definition;
  return { ...definition, nodes: definition.nodes.map(node => node.type === "core.llm" ? {
    ...node, config: { ...node.config, providerRef: model.providerRef, modelRef: model.modelRef },
  } : node) };
}


function browserModelBindings(graphs: WorkflowDefinitionV2[]): BrowserModelBinding[] {
  return graphs.flatMap(graph => graph.nodes.flatMap(node => node.type === "core.llm"
    ? [{ providerRef: String(node.config.providerRef ?? ""), modelRef: String(node.config.modelRef ?? "") }] : []));
}

function savedDocument(data: AccountData, id: string, revision?: number) {
  const entry=data.documents[id];
  if(!Object.prototype.hasOwnProperty.call(data.documents, id)) return undefined;
  if(revision===undefined || entry.document.definition.revision===revision) return entry.document;
  return entry.previous?.find(item=>item.definition.revision===revision)
    ?? Object.values(data.runs).find(item=>item.run.workflowId===id && item.run.revision===revision)?.snapshot;
}

function browserRunReferences({ run, definitions, snapshot }: LocalRun): RunReferenceSnapshot {
  if (!definitions && workflowReferenceUsages(snapshot.definition).length) {
    return { available: false, reason: "missing", targets: [], environments: [] };
  }
  const targets = Object.values(definitions ?? {}).map(definition => ({
    workflowId: definition.workflowId, revision: definition.revision, name: definition.name,
    definition, environmentRef: run.environmentRef,
  }));
  return { available: true, version: 1 as const, root: { workflowId: run.workflowId, revision: run.revision },
    rootEnvironmentRef: run.environmentRef, targetCount: targets.length, targets,
    environments: [{ environmentRef: run.environmentRef, environmentRevision: run.environmentRevision }] };
}

/** A scoped read must never restore a missing local version from a submission or a cloud draft. */
export async function readBrowserWorkflowGraph(account: string, id: string, revision: number, path: string[], runId?: string) {
  if (await owner() !== account) return;
  const data = await readAccountData<AccountData>(account, area);
  if (!data || await owner() !== account) return;
  if (!runId) return graphAtRevision(savedDocument(data, id, revision)?.definition, id, revision, path);
  const entry = data.runs[runId];
  if (entry?.run?.runId !== runId || entry.run.workflowId !== id || entry.run.revision !== revision) return;
  return graphAtRevision(entry.snapshot.definition, id, revision, path, browserRunReferences(entry));
}

function freezeReferences(data: AccountData, definition: WorkflowDefinitionV2) {
  const targets:Record<string,WorkflowDefinitionV2>={};
  const issue=fixedReferenceIssue(definition,(id,rev)=>{
    if(id===definition.workflowId && rev===definition.revision)return definition;
    return savedDocument(data,id,rev)?.definition;
  });
  if(issue) throw requestError(409,issue.code,issue.message);
  const visit=(graph:WorkflowDefinitionV2)=>{
    for(const ref of workflowReferenceUsages(graph)){
      const target=savedDocument(data,ref.workflowId,ref.revision)?.definition;
      if(!target || data.documents[ref.workflowId]?.document.archived || ref.environmentRef!=="browser") {
        throw requestError(409,"WORKFLOW_REFERENCE_UNAVAILABLE","引用的固定工作流版本未保存在当前浏览器或已归档。");
      }
      const key=`${ref.workflowId}@${ref.revision}`;
      if(Object.prototype.hasOwnProperty.call(targets,key))continue;
      targets[key]=target;
      visit(target);
    }
  };
  visit(definition);
  return targets;
}

function blockingReferences(data: AccountData, workflowId: string, revision?: number): WorkflowReferenceBlock[] {
  const result: WorkflowReferenceBlock[] = [];
  const identity = (definition: WorkflowDefinitionV2) => `${definition.workflowId}:${definition.revision}`;
  for (const { document } of Object.values(data.documents)) {
    const root = document.definition;
    if (document.archived || root.workflowId === workflowId) continue;
    const seen = new Set<string>();
    const visit = (source: WorkflowDefinitionV2, ancestry: WorkflowDefinitionV2[]) => {
      if (ancestry.length >= MAX_WORKFLOW_REFERENCE_DEPTH || seen.has(identity(source))) return;
      seen.add(identity(source));
      const chain = [...ancestry, source];
      for (const usage of workflowReferenceUsages(source)) {
        const target = savedDocument(data, usage.workflowId, usage.revision)?.definition;
        if (usage.workflowId === workflowId && (revision === undefined || revision === usage.revision)) {
          result.push({
            rootWorkflowId: root.workflowId, rootRevision: root.revision, rootName: root.name,
            sourceWorkflowId: source.workflowId, sourceRevision: source.revision, sourceName: source.name,
            sourceCurrent: data.documents[source.workflowId]?.document.definition.revision === source.revision,
            nodeId: usage.nodeId, nodeLabel: usage.nodeLabel, graphPath: usage.graphPath, environmentRef: usage.environmentRef,
            targetWorkflowId: workflowId, targetRevision: usage.revision, targetName: target?.name,
            chain: [...chain.map(identity), `${workflowId}:${usage.revision}`],
            chainNames: [...chain.map(graph => graph.name), target?.name ?? workflowId],
            blocking: true, indirect: ancestry.length > 0,
          });
        } else if (target) visit(target, chain);
      }
    };
    visit(root, []);
  }
  return result;
}

function activeRunUses(data: AccountData, workflowId: string) {
  return Object.values(data.runs).filter(item => (item.run.status === "running" || item.run.status === "waiting")
    && (item.run.workflowId === workflowId || Object.values(item.definitions ?? {}).some(definition => definition.workflowId === workflowId)));
}

function readThread(entry:LocalRun):WorkflowThreadV2{
  const {run,checkpoint,waitExpiresAt}=entry;
  const waiting=run.status==="waiting"?checkpoint?.waiting:undefined;
  return {threadId:run.threadId??run.runId,workflowId:run.workflowId,revision:run.revision,
    status:waiting?(waitExpiresAt&&Date.parse(waitExpiresAt)<=Date.now()?"expired":"waiting"):run.status==="running"?"active":"closed",
    currentRunId:run.runId,checkpointId:waiting?.id??"",state:checkpoint?.frames[0]?.state??{},stateVersion:entry.steps.length,
    interrupts:waiting?[{
      ...waiting, checkpointId: waiting.id, taskId: waiting.id,
      namespace: waiting.graphPath.length ? `${checkpointNamespace(waiting.graphPath)}|${waiting.id}` : waiting.id,
    }]:[],waitExpiresAt,updatedAt:run.finishedAt??run.startedAt??run.createdAt,
    nodeExecutions:checkpoint?.visits??entry.steps.length,toolCalls:checkpoint?.toolCalls??0,computeMs:checkpoint?.computeMs??0};
}

async function operateMemory(account:string, request:BrowserMemoryRequest):Promise<Record<string,JsonValue>>{
  type Entry={value:JsonValue;expires:number;version:number};
  const key=`workflow-memory:${JSON.stringify([request.scope,request.scope==="workflow"?request.workflowId:"",request.collection,request.key])}`;
  const now=Date.now();
  if(request.operation==="get"){
    const entry=await readAccountData<Entry>(account,key);
    return entry && entry.expires>now?{found:true,value:entry.value,version:entry.version}:{found:false,value:null,version:0};
  }
  const entry=await updateAccountData<Entry>(account,key,previous=>({
    value:request.operation==="delete"?null:request.value??null,
    expires:request.operation==="delete"?0:now+Math.max(1,Math.min(request.ttlMinutes,10080))*60_000,
    version:(previous?.version??0)+1,
  }));
  return {found:entry.expires>now,value:entry.value,version:entry.version};
}

export class BrowserWorkflowApi extends WorkflowApiV2 {
  private readonly pausedApprovals=new Map<string,{signature:string|undefined;until:number}>();
  private readonly workers = new Map<string, { worker: Worker; account: string; cancel: () => void }>();

  async list() {
    const data = await read(await owner());
    return { items: Object.values(data.documents).map(summarize).filter(item => !item.archived) };
  }

  async portfolioWorkflows(submitted: WorkflowSummaryV2[]): Promise<WorkflowSummaryV2[]> {
    const data = await read(await owner());
    const works = new Map<string, WorkflowSummaryV2>();
    for (const item of submitted) {
      const existing = works.get(item.workflowId);
      if (!existing || (existing.updatedAt === item.updatedAt && existing.revision < item.revision)
        || (existing.updatedAt ?? "") < (item.updatedAt ?? "")) works.set(item.workflowId, item);
    }
    for (const entry of Object.values(data.documents)) {
      const id = entry.document.definition.workflowId;
      if (entry.document.archived) works.delete(id);
      else works.set(id, { ...works.get(id), ...summarize(entry) });
    }
    for (const id of data.removedWorkflows ?? []) if (!data.documents[id]) works.delete(id);
    return [...works.values()];
  }

  async listPage(query: WorkflowLibraryQuery) {
    const { items } = await this.list();
    const search = query.search.trim().toLocaleLowerCase();
    const matches = items.filter(item => query.scope !== "course" && (!search || (item.name + " " + item.description).toLocaleLowerCase().includes(search)));
    matches.sort((a, b) => query.sort === "name" ? a.name.localeCompare(b.name) : (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    return { items: matches.slice((query.page - 1) * query.pageSize, query.page * query.pageSize), total: matches.length, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string, revision?: number) {
    const account = await owner();
    const data = await read(account);
    const saved = savedDocument(data, id, revision);
    if (saved) return saved;
    if (Object.prototype.hasOwnProperty.call(data.documents, id) || data.removedWorkflows?.includes(id) || Object.prototype.hasOwnProperty.call(Object.prototype, id)) {
      throw requestError(404, "NOT_FOUND", "本机没有此工作流版本。");
    }
    const path = "/api/learner?" + new URLSearchParams({ resource: "classwork", action: "own-workflow", id });
    const submitted = await sharedApiRequest<SubmittedWork>(path).catch(error => {
      if (error instanceof ApiRequestError && error.status === 404) throw requestError(404, "NOT_FOUND", "没有找到此工作流。");
      throw error;
    });
    if (submitted.ownerId !== account || submitted.document.definition.workflowId !== id || await owner() !== account) {
      throw requestError(404, "NOT_FOUND", "没有找到此工作流。");
    }
    const result = await update(account, current => restoreSubmittedWork(current, submitted));
    const restored = savedDocument(result, id, revision);
    if (!restored) throw requestError(404, "NOT_FOUND", "没有找到此工作流版本。");
    return restored;
  }

  async create(definition: WorkflowDefinitionV2, editor: EditorDocumentV2, creationId?: string) {
    const id = creationId || crypto.randomUUID();
    const account = await owner();
    const updated = await update(account, (data) => {
      if (data.documents[id]) return data;
      const updatedAt = timestamp();
      const document = { definition: { ...definition, workflowId: id, revision: 1 },
        editor: { ...editor, workflowId: id, definitionRevision: 1, editorRevision: 1 }, structuralValidity: true };
      freezeReferences(data, document.definition);
      return { ...data, documents: { ...data.documents, [id]: { document, updatedAt, createdAt: updatedAt } } };
    });
    const document = updated.documents[id].document;
    return { workflowId: id, revision: document.definition.revision, editorRevision: document.editor.editorRevision };
  }

  async save(definition: WorkflowDefinitionV2, editor: EditorDocumentV2, baseRevision: number, baseEditorRevision: number) {
    const account = await owner();
    const id = definition.workflowId;
    const result = await update(account, (data) => {
      const entry = data.documents[id];
      if (!entry) throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
      if (entry.document.definition.revision !== baseRevision || entry.document.editor.editorRevision !== baseEditorRevision) {
        throw requestError(409, "REVISION_CONFLICT", "工作流在另一窗口更新，请重新打开。");
      }
      const revision = baseRevision + 1;
      freezeReferences(data, definition);
      return { ...data, documents: { ...data.documents, [id]: { ...entry, updatedAt: timestamp(), previous: [...entry.previous ?? [], entry.document],
        document: { ...entry.document.resourceHints?{resourceHints:entry.document.resourceHints}:{},definition: { ...definition, revision }, editor: { ...editor, editorRevision: baseEditorRevision + 1, definitionRevision: revision }, structuralValidity: true } } } };
    });
    return { workflowId: id, revision: result.documents[id].document.definition.revision, editorRevision: result.documents[id].document.editor.editorRevision };
  }

  async saveEditor(editor: EditorDocumentV2, baseEditorRevision: number) {
    const account = await owner();
    const id = editor.workflowId;
    const result = await update(account, (data) => {
      const entry = data.documents[id];
      if (!entry) throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
      const { document } = entry;
      if (document.editor.editorRevision !== baseEditorRevision || document.definition.revision !== editor.definitionRevision) {
        throw requestError(409, "REVISION_CONFLICT", "工作流在另一窗口更新，请重新打开。");
      }
      // A layout save advances only the editor. Execution snapshots keep their original revision.
      const layout = { ...editor, editorRevision: baseEditorRevision + 1 };
      const next = { ...entry, updatedAt: timestamp(), document: { ...document, editor: layout } };
      return { ...data, documents: { ...data.documents, [id]: next } };
    });
    return { editorRevision: result.documents[id].document.editor.editorRevision };
  }
  currentOwner(){return owner()}
  async packageSource(root:WorkflowDocumentV2, share:boolean,identity:"component"|"pinned"|{fixed:(id:string, revision:number)=>WorkflowDocumentV2|undefined}="component"):Promise<WorkflowPackage>{
    const account=await owner();
    if(typeof identity==="object"){
      // A read-only package supplies its own closure, never the viewer's documents or tools.
      const children=[...fixedDrafts(root,identity.fixed).values()];
      const source:WorkflowPackage={format:"eduflow.workflow",version:2,root:{...root,resourceHints:root.resourceHints??[]},children};
      return share ? this.sharePackage(account,source,"component") : portableFiles(source);
    }
    const data=await read(account);
    const children=[...fixedDrafts(root,(id,revision)=>data.documents[id]?.document.archived?undefined:savedDocument(data,id,revision)).values()];
    const original=savedDocument(data,root.definition.workflowId,root.definition.revision);
    const full={...root,resourceHints:original?.resourceHints??root.resourceHints};
    const source:WorkflowPackage={format:"eduflow.workflow",version:2,root:full,children};
    if(!share)return portableFiles(source);
    if(identity==="pinned"){
      const active=data.documents[root.definition.workflowId]?.document;
      if(!active || active.archived || active.definition.revision!==root.definition.revision)
        throw Error("作品已更新或不可用，请重新确认。");
      source.root={...active,resourceHints:[]};
      source.children=children.map(child=>({...child,resourceHints:[]}));
    }else{
      const tools=await describeTools(await browserToolConnections(account));
      source.root=withHints(full,tools);
      source.children=children.map(d=>withHints(d,tools));
    }
    return this.sharePackage(account,source,identity);
  }

  private async sharePackage(account:string,source:WorkflowPackage,identity:"component"|"pinned"){
    const pack=portableFiles(portablePackage(source,identity));
    const env=await readBrowserModelEnvironment(account);
    const secrets=[...browserToolCredentialValues(account),env.legacy?.key??"",...env.localProviders.map(p=>providerKey(account,p))];
    if(containsBrowserRunSecret(pack as unknown as JsonValue,secrets))throw Error("发现可能的密钥或私密配置，请检查提示词、代码和固定值后重试。");
    if(new Blob([JSON.stringify(pack)]).size>maxPackageBytes)throw Error("工作流包超过 8 MB，请精简固定内容。");
    if(account!==await owner())throw Error("账号已切换，请重新选择作品。");
    return pack;
  }

  async importPackage(source:WorkflowPackage, choices:Record<string,PackChoice>){
    const account=await owner();
    const [env,tools]=await Promise.all([this.environments(),this.tools()]);
    const clean=portablePackage(source);
    if(containsBrowserRunSecret(clean as unknown as JsonValue))throw Error("文件含疑似凭据，请检查固定内容。");
    const pack=bindPackage(clean,choices,env.items[0],tools.items);
    const docs=packageDocuments(pack);
    remapDocuments(pack,docs.map(()=>crypto.randomUUID()));
    if(account!==await owner())throw Error("账号已切换，请重新导入。");
    await update(account,data=>{
      const documents={...data.documents}, stamp=timestamp();
      const names=new Set(Object.values(documents).map(v=>v.document.definition.name));
      for(const document of docs){
        const d=document.definition;
        if(documents[d.workflowId])throw Error("作品标识冲突，请重新导入。");
        const base=d.name.replace(/(?: · 副本(?: [0-9]+)?)+$/u,"")+" · 副本";
        let name=base;
        for(let i=2;names.has(name);i++)name=base+" "+i;
        d.name=name;names.add(name);
        documents[d.workflowId]={document,createdAt:stamp,updatedAt:stamp};
      }
      const result={...data,documents};
      freezeReferences(result,pack.root.definition);
      return result;
    });
    return pack.root.definition.workflowId;
  }

  // Resolve only pending references. Never replace a newer child revision or silently upgrade a caller.
  async configurePackage(root:WorkflowDocumentV2, choices:Record<string,PackChoice>){
    const account=await owner();
    const [env,tools]=await Promise.all([this.environments(),this.tools()]);
    if(account!==await owner())throw Error("账号已切换，请重新打开。");
    const id=root.definition.workflowId;
    const saved=await update(account,data=>{
      const current=data.documents[id]?.document;
      if(!current || current.archived || current.definition.revision!==root.definition.revision || current.editor.editorRevision!==root.editor.editorRevision)
        throw Error("作品已更新，请重新打开。");
      const children=[...fixedDrafts(current,(key,rev)=>savedDocument(data,key,rev)).values()];
      const source:WorkflowPackage={format:"eduflow.workflow",version:1,root:current,children};
      const target=bindPackage(source,choices,env.items[0],tools.items);
      const copies=new Map(packageDocuments(target).map(d=>[workflowDocumentIdentity(d),d]));
      const documents={...data.documents};
      const revised=new Map<string,number>();
      function commit(doc:WorkflowDocumentV2):number{
        const key=workflowDocumentIdentity(doc);
        const existing=revised.get(key);
        if(existing!==undefined)return existing;
        const next=copies.get(key)!;
        for(const node of next.definition.nodes){
          const ref=workflowReferenceInNode(node);
          if(!ref)continue;
          const child=savedDocument(data,ref.workflowId,ref.revision)!;
          node.config.workflowRef={workflowId:ref.workflowId,revision:commit(child)};
        }
        const d=doc.definition;
        if(canonicalize(next.definition)!==canonicalize(d)){
          const entry=documents[d.workflowId];
          if(!entry || entry.document.archived || entry.document.definition.revision!==d.revision)
            throw Error("「"+d.name+"」已有新版本，请先确认固定引用版本。");
          next.definition.revision=next.editor.definitionRevision=d.revision+1;
          next.editor.editorRevision=entry.document.editor.editorRevision+1;
          documents[d.workflowId]={...entry,document:next,previous:[...entry.previous??[],entry.document],updatedAt:timestamp()};
        }
        revised.set(key,next.definition.revision);
        return next.definition.revision;
      }
      commit(current);
      const result={...data,documents};
      freezeReferences(result,documents[id].document.definition);
      return result;
    });
    return saved.documents[id].document;
  }

  async teachingSource(id:string){
    const account=await owner(), data=await read(account), root=data.documents[id]?.document;
    if(!root||root.archived)throw Error("本机未找到原作，请读取已同步的云端工作流。");
    const children=[...fixedDrafts(root,(key,revision)=>savedDocument(data,key,revision)).values()];
    const tools=await describeTools(await browserToolConnections(account));
    const pack=teachingPack({root:withHints(root,tools),children:children.map(d=>withHints(d,tools))});
    const models=await this.workflowModels(account,root.definition,Object.fromEntries(children.map(d=>[d.definition.workflowId+"@"+d.definition.revision,d.definition]))).catch(()=>({}));
    const secrets=[...browserToolCredentialValues(account),...Object.values(models).map(m=>(m as {key?:string}).key??"")];
    if(containsBrowserRunSecret(pack as unknown as JsonValue,secrets))throw Error("工作流可能包含私密值，请移除后再使用。");
    return pack;
  }

  async openClassStarter(id:string, root:WorkflowDocumentV2, children:WorkflowDocumentV2[]) {
    const account=await owner(), { defaultBinding }=await readBrowserModelEnvironment(account);
    const childIds=new Map(children.map((c,index)=>[c.definition.workflowId+"@"+c.definition.revision,id+"-sub-"+(index+1)]));
    const workspace=await update(account,data=>{
      if(data.documents[id])return data;
      const documents={...data.documents};
      const stamp=timestamp();
      for(const source of [...children,root]){
        const workflowId=source===root?id:childIds.get(source.definition.workflowId+"@"+source.definition.revision)!;
        const definition=bindBrowserWorkflowModel(structuredClone({...source.definition,workflowId,revision:1}),defaultBinding);
        for(const node of definition.nodes){
          if(node.type==="core.tool"&&!node.config.toolRef){
            const hint=source.resourceHints?.find(h=>h.node===node.id);
            node.config.toolRef="eflow:pending:tool:"+(hint?.kind??"any")+":"+workflowId+":"+node.id;
          }
          if(node.type==="core.llm"&&!node.config.providerRef)node.config.providerRef="eflow:pending:model:default";
          const ref=node.config.workflowRef;
          if(ref && typeof ref==="object" && !Array.isArray(ref)){
            const target=childIds.get(ref.workflowId+"@"+ref.revision);
            if(!target)throw requestError(422,"MISSING_CLASS_COMPONENT","起步工作流缺少固定版本的子流程。");
            node.config.workflowRef={workflowId:target,revision:1};node.config.environmentRef="browser";
          }
        }
        documents[workflowId]={document:{resourceHints:source.resourceHints,definition,editor:{...source.editor,workflowId,definitionRevision:1,editorRevision:1},structuralValidity:true},createdAt:stamp,updatedAt:stamp};
      }
      const next={...data,documents};freezeReferences(next,documents[id].document.definition);return next;
    });
    return {workflowId:id,revision:workspace.documents[id].document.definition.revision};
  }
  async useTemplate(templateId: string, options: {name?: string; fresh?: boolean; creationId?: string; environmentRef?: string; bindings?: WorkflowTemplateBinding[]} = {}) {
    const account = await owner();
    const details = await super.template(templateId, "course").catch(async error => {
      if(!(error instanceof ApiRequestError) || error.status!==404)throw error;
      return super.template(templateId,"starter");
    });
    if(account!==await owner())throw requestError(409,"ACCOUNT_CHANGED","账号已切换，请重新进入模板。");
    if(details.package){
      const id=options.fresh?(options.creationId || crypto.randomUUID()):templateId;
      if(details.workflowId!==templateId || (options.environmentRef && options.environmentRef!=="browser") ||
        !/^[A-Za-z0-9_.:-]{1,160}$/.test(id) || id in Object.prototype || id==="prototype")
        throw requestError(422,"BROWSER_TEMPLATE_INVALID","请重新选择本机模板。");
      const {items,environment}=await this.tools();
      if(!environment)throw Error("当前账号尚未加载本机执行资源，请重试。");
      const pack=browserTemplatePackage(details,id,options.name?.trim()||details.name,{items,environment},options.bindings??[]);
      if(account!==await owner())throw requestError(409,"ACCOUNT_CHANGED","账号已切换，请重新进入模板。");
      const workspace=await update(account,data=>{
        if(data.documents[id]){
          if(data.documents[id].document.archived)throw Error("本机已有归档作品，请先恢复作品。");
          return data;
        }
        const documents={...data.documents},stamp=timestamp();
        for(const document of packageDocuments(pack)){
          const key=document.definition.workflowId;
          if(documents[key])throw Error("本机已有同编号作品，请重新创建。");
          documents[key]={document,createdAt:stamp,updatedAt:stamp};
        }
        const result={...data,documents};
        freezeReferences(result,pack.root.definition);
        return result;
      });
      return {workflowId:id,revision:workspace.documents[id].document.definition.revision};
    }
    const [models, connections] = await Promise.all([readBrowserModelEnvironment(account), browserToolConnections(account)]);
    const initial = bindBrowserWorkflowModel({ ...details.definition, name: options.name?.trim() || details.name }, models.defaultBinding);
    const requirements = unresolvedCapabilities(details.definition);
    const bindings = (options.bindings ?? []).map((selection): CapabilityBinding => {
      const requirement = requirements.find(item => item.nodeId === selection.nodeId && item.field === selection.field
        && JSON.stringify(item.graphPath) === JSON.stringify(selection.graphPath));
      if (!requirement || selection.componentId || options.environmentRef !== "browser") {
        throw requestError(409, "BROWSER_TEMPLATE_BINDING_INVALID", "此模板连接与当前浏览器的节点配置不匹配。");
      }
      if (requirement.kind === "provider") {
        if (!selection.modelRef || !models.providers.some(item => item.ref === selection.reference && item.modelRefs.includes(selection.modelRef!))) {
          throw requestError(409, "BROWSER_TEMPLATE_MODEL_MISSING", "模型设置已变更，请重新选择本机模型。");
        }
        return { ...requirement, reference: selection.reference, modelRef: selection.modelRef };
      }
      const tool = connections.flatMap(connection => connection.tools).find(item => item.ref === selection.reference);
      if (!tool || tool.contractDigest !== selection.contractDigest || !templateToolCompatible(requirement, tool)) {
        throw requestError(409, "BROWSER_TEMPLATE_TOOL_MISSING", "工具连接已变更或参数不匹配，请重新选择。");
      }
      return { ...requirement, reference: tool.ref, contractDigest: tool.contractDigest };
    });
    const definition = bindings.length ? applyCapabilityBindings(initial, bindings) : initial;
    return this.create(definition, createEditorV2(definition), options.fresh ? options.creationId : templateId);
  }

  async copy(id: string, revision: number, name?: string, creationId?: string) {
    const { definition, editor } = await this.get(id, revision);
    return this.create({ ...definition, name: name ?? `${definition.name} 副本` }, editor, creationId);
  }
  async rename(id: string, baseRevision: number, name: string) {
    const { definition, editor } = await this.get(id);
    return this.save({ ...definition, name }, editor, baseRevision, editor.editorRevision);
  }
  async deleteImpact(id: string) {
    await this.get(id);
    const data = await read(await owner());
    const entry = data.documents[id];
    if (!entry) throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
    const references = blockingReferences(data, id);
    return {
      revision: entry.document.definition.revision, revisions: 1 + (entry.previous?.length ?? 0),
      runs: Object.values(data.runs).filter(item => item.run.workflowId === id).length,
      activeRuns: activeRunUses(data, id).length, referenceCount: references.length, blockingReferences: references.slice(0, 50),
    };
  }
  private async retireDocument(id: string, revision: number, archive: boolean) {
    const account = await owner();
    await update(account, (data) => {
      const entry = data.documents[id];
      if (!entry || entry.document.definition.revision !== revision) throw requestError(409, "REVISION_CONFLICT", "工作流已更新，请重新打开。");
      if (activeRunUses(data, id).length) throw requestError(409, "WORKFLOW_BUSY", "请先结束正在使用此工作流的运行。");
      if (blockingReferences(data, id).length) {
        throw requestError(409, "WORKFLOW_REFERENCED", "此工作流仍被固定版本引用。");
      }
      if (archive) {
        return { ...data, documents: { ...data.documents, [id]: { ...entry, updatedAt: timestamp(), document: { ...entry.document, archived: true } } } };
      }
      return { ...data, removedWorkflows: [...new Set([...(data.removedWorkflows ?? []), id])],
        documents: Object.fromEntries(Object.entries(data.documents).filter(([key]) => key !== id)),
        runs: Object.fromEntries(Object.entries(data.runs).filter(([, item]) => item.run.workflowId !== id)),
      };
    });
    return { ok: true };
  }

  async remove(id: string, revision: number) { return this.retireDocument(id, revision, false); }
  async archive(id: string, revision: number) { return this.retireDocument(id, revision, true); }
  async buildCloudDocument(document: WorkflowDocumentV2): Promise<BrowserSyncedDocument> {
    const account = await owner();
    const [data, connections] = await Promise.all([read(account), browserToolConnections(account)]);
    const workflows = [...fixedDrafts(document, (id, revision) => data.documents[id]?.document.archived
      ? undefined : savedDocument(data, id, revision)).values()].map(syncedDraftDocument);
    const refs = new Set(publicConnectionUsages([document, ...workflows]).map(resource => resource.ref));
    const portable: SyncedBrowserConnection[] = [];
    for (const connection of connections) {
      const used = connection.tools.filter(tool => refs.has(tool.ref));
      if (!used.length) continue;
      const { id, version, title, kind, method, transport, auth, headerName, clientId, scopes } = connection;
      const { url, requiresLocalUrl } = syncableBrowserUrl(connection.url);
      const prefix = `browser:${id}:${version}:`;
      const tools = used.map(tool => ({
        externalName: tool.ref.slice(prefix.length), name: tool.name, description: tool.description,
        input: JSON.stringify(tool.inputSchema), output: JSON.stringify(tool.outputSchema ?? {}),
        readOnly: tool.declaredReadOnly, destructive: tool.declaredDestructive, digest: tool.contractDigest,
      }));
      const spec = syncedBrowserConnectionSchema.safeParse({
        id, version, title, kind, method, transport, auth, headerName, clientId, scopes, url,
        requiresLocalUrl: Boolean(requiresLocalUrl || connection.requiresLocalUrl), tools,
      });
      if (!spec.success) {
        throw new Error(`无法同步「${title}」的连接配置。请检查地址、授权方式和工具契约。`);
      }
      portable.push(spec.data);
    }
    const result: BrowserSyncedDocument = { ...syncedDraftDocument(document), dependencies: {
      version: 2, workflows, connections: portable,
    } };
    await validateDraftDependencies(result);
    return result;
  }

  private async mergeCloudDrafts(account: string, items: BrowserCloudDraft[], mode: SyncMode, choice?: { conflict: SyncConflict; useCloud: boolean }) {
    const result: SyncResult = { count: items.length, updated: 0, conflicts: [] };
    const preferences = new Map(await Promise.all(items.map(async ({ workflow_id: id }) =>
      [id, await readAccountData<SyncPreference>(account, `workflow-sync:${id}`)] as const)));
    const connections = new Map<string, BrowserToolConnection[]>();
    for (const { workflow_id: id, document, version } of items) {
      if (id !== document.definition.workflowId || id !== document.editor.workflowId || Object.prototype.hasOwnProperty.call(Object.prototype, id)
        || !Number.isSafeInteger(version) || version < 1) throw new Error("云端工作流标识或版本无效。");
      const imported: BrowserToolConnection[] = [];
      connections.set(id, imported);
      await validateDraftDependencies(document);
      const bundle = document.dependencies;
      if (!bundle) continue;
      if (bundle.version === 2) {
        for (const connection of bundle.connections) {
          const spec = syncedBrowserConnectionSchema.parse(connection);
          imported.push({ ...spec, tools: await syncedBrowserTools(spec), synced: true });
        }
        continue;
      }
      for (const connection of bundle.publicConnections) {
        const spec = publicHttpConnectionSchema.parse(connection);
        const tool = await publicHttpTool(spec);
        imported.push({ ...spec, kind: "http", method: "GET", auth: "none", transport: "direct", title: tool.name, tools: [tool], synced: true });
      }
      for (const connection of bundle.publicMcpConnections ?? []) {
        const spec = publicMcpConnectionSchema.parse(connection);
        const tools = await publicMcpTools(spec);
        imported.push({ ...spec, kind: "mcp", method: "GET", auth: "none", transport: "direct", title: tools[0].group ?? tools[0].name,
          tools, synced: true });
      }
    }
    if (account !== await owner()) throw new Error("账号已切换，请重新读取。");
    await update(account, (data) => {
      const documents = { ...data.documents };
      const now = timestamp();
      const accepted: BrowserCloudDraft[] = [];
      // Recheck local revisions inside the write transaction, after network and dependency checks.
      for (const entry of items) {
        const id = entry.workflow_id;
        const local = documents[id];
        const preference = preferences.get(id);
        const version = local?.cloud?.version ?? preference?.version ?? 0;
        let action = syncAction(local, entry, preference, mode);
        if (choice) {
          if (!local || local.document.archived || version !== choice.conflict.version || !sameHead(local.document, choice.conflict.local)) {
            throw new Error("本机版本已变化，请重新读取后再选择。");
          }
          if (!choice.useCloud) {
            documents[id] = { ...local, cloud: { version: entry.version } };
            continue;
          }
          action = "replace";
        }
        if (mode === "auto" && data.removedWorkflows?.includes(id)) continue;
        const modifiedAt = entry.updated_at && Number.isFinite(Date.parse(entry.updated_at))
          ? new Date(entry.updated_at).toISOString() : undefined;
        if (action === "skip") {
          // Backfill old imports only when the stored baseline still matches.
          if (local?.cloud?.version === entry.version && modifiedAt &&
              local.cloud.modifiedAt !== modifiedAt && draftMetadata(local).storage === "synced") {
            documents[id] = { ...local, cloud: { ...local.cloud, modifiedAt, syncedAt: now } };
            result.updated++;
          }
          continue;
        }
        if (action === "ask") {
          result.conflicts.push({ account, local: local.document, remote: entry, version });
          continue;
        }
        const next = action === "match" ? local : replaceHead(local, syncedDraftDocument(entry.document), now);
        if (action === "replace" || local?.cloud?.modifiedAt !== modifiedAt) result.updated++;
        documents[id] = { ...next, cloud: { ...baseline(entry.version, next.document), modifiedAt, syncedAt: now } };
        accepted.push(entry);
      }
      const imported = accepted.flatMap(entry => connections.get(entry.workflow_id) ?? []);
      // Prefer standalone cloud heads over pinned children when importing both.
      for (const { document } of accepted) {
        for (const child of document.dependencies?.workflows ?? []) {
          const { workflowId: id, revision, name } = child.definition;
          const existing = documents[id];
          if (!existing) {
            documents[id] = { document: child, updatedAt: now, createdAt: now };
            continue;
          }
          const saved = savedDocument({ ...data, documents }, id, revision);
          if (saved) {
            if (canonicalize(saved.definition) !== canonicalize(child.definition)) {
              throw new Error(`「${name}」的本机版本 ${revision} 与云端内容不同，本机编辑已保留。请核对该子流程版本后重试。`);
            }
          } else {
            documents[id] = { ...existing, previous: [...(existing.previous ?? []), child] };
          }
        }
      }
      const publicConnections = new Map<string, BrowserToolConnection>();
      for (const connection of [...(data.publicConnections ?? []), ...imported]) {
        const key = `${connection.id}@${connection.version}`;
        const existing = publicConnections.get(key);
        if (existing && (existing.url !== connection.url || existing.kind !== connection.kind ||
          existing.transport !== connection.transport || existing.auth !== connection.auth || existing.method !== connection.method ||
          Boolean(existing.requiresLocalUrl) !== Boolean(connection.requiresLocalUrl) ||
          existing.headerName !== connection.headerName || existing.clientId !== connection.clientId ||
          canonicalize(existing.scopes ?? []) !== canonicalize(connection.scopes ?? []))) {
          throw new Error("同步连接与已保存的同版本连接不同，请核对连接版本。");
        }
        const tools = new Map(existing?.tools.map(tool => [tool.ref, tool]));
        for (const tool of connection.tools) {
          const previous = tools.get(tool.ref);
          if (previous && previous.contractDigest !== tool.contractDigest) throw new Error("同步工具与已保存的同版本工具不同，请核对连接版本。");
          tools.set(tool.ref, previous ?? tool);
        }
        publicConnections.set(key, { ...(existing ?? connection), tools: [...tools.values()] });
      }
      const removedWorkflows = data.removedWorkflows?.filter(id => !accepted.some(entry => entry.workflow_id === id));
      return { ...data, removedWorkflows, documents, publicConnections: [...publicConnections.values()] };
    });
    return result;
  }

  async syncSettings(id: string) {
    const account = await owner();
    const entry = (await read(account)).documents[id];
    const pref = await readAccountData<SyncPreference>(account, `workflow-sync:${id}`);
    const version = entry?.cloud?.version ?? pref?.version ?? 0;
    return { enabled: !!pref?.enabled || (version > 0 && !pref?.paused), version,
      hasBackup: !!entry?.backup, paused: !!pref?.paused };
  }

  async checkCloudDocuments(mode: SyncMode, id?: string): Promise<SyncResult> {
    const account = await owner();
    const data = await read(account);
    const emptyResult = { count: 0, updated: 0, conflicts: [] };
    const localIds = Object.keys(data.documents).filter(key => (!id || key === id) && !data.documents[key].document.archived);

    const { items } = await sharedApiRequest<{ items: BrowserCloudDraft[] }>(browserDraftEndpoint,
      mode === "auto" ? { signal: AbortSignal.timeout(8000) } : undefined);
    const selected = items.filter(item => {
      if (id && id !== item.workflow_id) return false;
      if (mode !== "auto") return true;
      const local = data.documents[item.workflow_id];
      if (data.removedWorkflows?.includes(item.workflow_id) || item.document.archived) return false;
      if (!local) return true;
      const backfill = local.cloud?.version === item.version && !local.cloud.modifiedAt &&
        Boolean(item.updated_at) && draftMetadata(local).storage === "synced";
      return localIds.includes(item.workflow_id) && ((local.cloud?.version ?? 0) < item.version || backfill);
    });
    if (!selected.length) return emptyResult;
    return this.mergeCloudDrafts(account, selected, mode);
  }

  async importCloudDocuments() {
    return (await this.checkCloudDocuments("import")).count;
  }

  async resolveCloudConflict(conflict: SyncConflict, useCloud: boolean) {
    const account = await owner();
    if (account !== conflict.account) throw new Error("账号已切换，请重新读取。");
    const { items } = await sharedApiRequest<{ items: BrowserCloudDraft[] }>(browserDraftEndpoint);
    const latest = items.find(item => item.workflow_id === conflict.remote.workflow_id);
    if (!latest || latest.version !== conflict.remote.version) throw new Error("云端版本已变化，请重新读取后再选择。");
    await this.mergeCloudDrafts(account, [latest], "inspect", { conflict, useCloud });
  }

  async restoreSyncBackup(expected: WorkflowDocumentV2) {
    const id = expected.definition.workflowId;
    await update(await owner(), data => {
      const local = data.documents[id];
      if (!local?.backup || local.document.archived || !sameHead(local.document, expected)) throw new Error("本机版本已变化，请重新打开工作流。");
      const next = replaceHead(local, local.backup, timestamp());
      return { ...data, documents: { ...data.documents, [id]: next } };
    });
  }

  async uploadCloudDocument(document: BrowserSyncedDocument, version: number, account: string) {
    if (account !== await owner()) throw new Error("账号已切换，请重新打开工作流。");
    const id = document.definition.workflowId;
    const entry = (await read(account)).documents[id];
    if (!entry || entry.document.archived || !sameHead(document, entry.document) || (entry.cloud && entry.cloud.version !== version)) {
      throw new Error("工作流已变化，请重新打开后再上传。");
    }
    const saved = await sharedApiRequest<{ version: number; updated_at?: string }>(browserDraftEndpoint, { method: "PUT", body: JSON.stringify({ document: portableFiles(document), version }) });
    await update(account, data => {
      const local = data.documents[id];
      if (!local || (local.cloud?.version ?? 0) >= saved.version) return data;
      // A save during PUT is a new local edit, so baseline the sent snapshot only.
      return { ...data, documents: { ...data.documents, [id]: { ...local, cloud: { ...baseline(saved.version, document), modifiedAt: saved.updated_at, syncedAt: timestamp() } } } };
    });
  }

  async configuration() {
    return (await read(await owner())).configuration ?? { revision: 0, variables: [], environments: [], defaultEnvironmentId: null };
  }
  async addPackageVariables(items:WorkflowConfiguration["variables"]){
    if(items.some(v=>!v.key||v.key in Object.prototype||containsBrowserRunSecret({[v.key]:v.value})))throw Error("普通变量不能保存密钥或无效字段。");
    await update(await owner(),data=>{
      const config=data.configuration??{revision:0,variables:[]};
      if(items.some(v=>config.variables.some(x=>x.key===v.key)))throw Error("变量已经存在，请重新打开配置。");
      return {...data,configuration:{...config,revision:config.revision+1,variables:[...config.variables,...items]}};
    });
  }
  async saveConfiguration(config: WorkflowConfiguration) {
    const data = await update(await owner(), current => ({ ...current, configuration: { ...config, revision: config.revision + 1 } }));
    return data.configuration!;
  }
  async capabilities() { return { operations }; }
  async environments() {
    const models = await readBrowserModelEnvironment(await owner());
    const env: WorkflowEnvironment = { environmentRef: "browser", environmentRevision: "1", name: "在此浏览器运行",
      capabilities: [...browserWorkflowCapabilities, "function"],
      providers: models.providers.map(item => ({ ...item, origin: "user" })), connectors: [] };
    return { items: [env] };
  }
  async mcpMarket(query?: Parameters<typeof readBrowserMcpMarket>[0]) {
    await owner();
    return readBrowserMcpMarket(query);
  }
  async tools():Promise<{items:WorkflowTool[];environment?:WorkflowEnvironment}> {
    const account=await owner();
    const [connections,environment,workspace]=await Promise.all([browserToolConnections(account),this.environments(),read(account)]);
    const items=await describeTools(connections);
    if(account!==await owner())throw requestError(409,"ACCOUNT_CHANGED","账号已切换，请重新读取本机资源。");
    return {items,environment:{...environment.items[0],
      availableVariableKeys:workspace.configuration?.variables.map(item=>item.key)??[]}};
  }
  async extensions<T>() { return { connections: [], functions: [] } as T; }
  async references(id: string, revision?: number) {
    const account = await owner();
    const graph = (await this.get(id, revision)).definition;
    const data = await read(account);
    return { workflowId: id, revision: graph.revision, items: workflowReferenceUsages(graph).map((usage): WorkflowReferenceItem => {
      const target = savedDocument(data, usage.workflowId, usage.revision);
      const archived = data.documents[usage.workflowId]?.document.archived;
      return { ...usage, target:
        {workflowId:usage.workflowId,revision:usage.revision,name:target?.definition.name,environmentRef:usage.environmentRef,
         currentRevision:data.documents[usage.workflowId]?.document.definition.revision,available:Boolean(target && !archived),
         ...(archived ? { reason: "archived" as const } : !target ? { reason: "missing" as const } : {})}
      };
    }) };
  }
  async referencedBy(id: string, revision?: number) {
    return { workflowId: id, mode: "current-closure" as const, items: blockingReferences(await read(await owner()), id, revision) };
  }
  async threads(id: string) {
    const runs = (await read(await owner())).runs;
    return { items:Object.values(runs).filter(entry=>entry.run.workflowId===id && entry.run.threadId).map(readThread) };
  }
  async thread(id:string) { return readThread(await this.localRun(id)); }
  async p5<T>(body: Record<string, unknown>): Promise<T> {
    if (body.action !== "history" || typeof body.threadId !== "string") {
      throw requestError(409, "BROWSER_UNAVAILABLE", "此操作需要当前浏览器支持的会话入口。");
    }
    const { checkpoint } = await this.localRun(body.threadId);
    const frame = checkpoint?.frames.find(candidate => checkpointNamespace(candidate.graphPath) === body.namespace
      && JSON.stringify(candidate.graphPath) === JSON.stringify(body.graphPath));
    if (!frame || !checkpoint?.waiting || checkpoint.waiting.id !== body.checkpointId) {
      throw requestError(404, "CHECKPOINT_MISSING", "未找到此子图检查点的流程数据。");
    }
    return { items: [{ checkpointId: body.checkpointId, namespace: body.namespace, state: frame.state }] } as T;
  }
  async resumeThread(id:string,checkpointId:string,responses:Record<string,JsonValue>,currentRunId?:string) {
    if(currentRunId && currentRunId!==id) throw requestError(409,"WAIT_EXPIRED","已切换等待运行，请重新加载。");
    const account=await owner();
    const pending=(await read(account)).runs[id];
    if(!pending||pending.run.status!=="waiting"||pending.checkpoint?.waiting?.id!==checkpointId)throw requestError(409,"WAIT_EXPIRED","该确认已提交或失效。");
    const {models,plan}=await this.preparePlan(account,pending.snapshot.definition,pending.definitions??{},pending.input);
    const prior=this.pausedApprovals.get(id);
    const {approveRun}=await import("./runConsent");
    const approval=await approveRun(plan,prior&&prior.until>Date.now()?prior.signature:undefined);
    if(!approval||await owner()!==account)throw requestError(422,"CANCELLED","已取消继续运行。");
    const data=await update(account,previous=>{
      const entry=previous.runs[id];
      if(!entry || entry.run.status!=="waiting" || entry.checkpoint?.waiting?.id!==checkpointId) throw requestError(409,"WAIT_EXPIRED","该确认已提交或失效。");
      if(entry.waitExpiresAt && Date.parse(entry.waitExpiresAt)<=Date.now()) throw requestError(409,"WAIT_EXPIRED","此确认已过期。");
      if(!Object.prototype.hasOwnProperty.call(responses,checkpointId)) throw requestError(400,"INVALID_INTERRUPT_RESPONSE","请填写当前确认表单。");
      validateBrowserAnswer(entry.checkpoint,responses[checkpointId]);
      return {...previous,runs:{...previous.runs,[id]:{...entry,run:{...entry.run,status:"running",finishedAt:undefined}}}};
    });
    this.pausedApprovals.delete(id);
    await this.startWorker(account,data.runs[id],responses[checkpointId],{approval,models,signature:plan.signature});
    return {runId:id,revision:data.runs[id].run.revision,status:"running" as const,historyExpired:false};
  }
  async cancelThread(id:string) { await this.cancel(id); return {ok:true}; }
  async evaluations(runId: string) {
    const entry = await this.localRun(runId);
    const { run: stored } = entry;
    const run = stored.status === "running" && !this.workers.has(runId) ? { ...stored, status: "cancelled" as const } : stored;
    const basic = browserRunEvaluation({ ...entry, run });
    return { items: [...(basic ? [basic] : [])], runStatus: run.status, runId };
  }

  async evaluationConfig(id: string) {
    const data = await read(await owner());
    return { config: data.evaluationConfigs?.[id] ?? {
      workflowId: id, version: 0, enabled: false, goal: "", criteria: [], providerRef: null, modelRef: null, environmentRef: null, updatedAt: null,
    } };
  }

  async saveEvaluationConfig():Promise<never>{
    throw requestError(410,"RETIRED","请在运行详情中查看改进建议。");
  }
  async retryEvaluation():Promise<never>{
    throw requestError(410,"RETIRED","请在运行详情中查看改进建议。");
  }


  async modelDefault() { return (await readBrowserModelEnvironment(await owner())).defaultBinding; }

  private workflowModels(account: string, definition: WorkflowDefinitionV2, references: Record<string, WorkflowDefinitionV2>) {
    return resolveBrowserWorkflowModels(account, browserModelBindings([definition, ...Object.values(references)]));
  }

  async validateDraft(definition: WorkflowDefinitionV2, _environmentRef: string, _input: JsonValue | undefined, generation: number): Promise<WorkflowCompileResult> {
    const { checkBrowserWorkflow } = await import("./executeBrowserWorkflow");
    try {
      const account = await owner();
      const [workspace, connections] = await Promise.all([read(account), browserToolConnections(account)]);
      const definitions = freezeReferences(workspace, definition);
      checkBrowserWorkflow(definition, undefined, {
        definitions, tools: connections.flatMap(connection => connection.tools),
        models: await this.workflowModels(account, definition, definitions),
      });
      return { valid: true, diagnostics: [], requiredCapabilities: [], draftGeneration: generation, checks: { structure: true, environment: true, input: "unchecked" } };
    } catch (error) {
      return { valid: false, diagnostics: [{ code: "BROWSER_UNAVAILABLE", severity: "error", message: error instanceof Error ? error.message : "当前配置无法在浏览器运行。" }],
        requiredCapabilities: [], draftGeneration: generation, checks: { structure: false, environment: false, input: "unchecked" } };
    }
  }

  async testNode(body: WorkflowNodeTestInput, signal?: AbortSignal, variableEnvironmentId?: string): Promise<WorkflowNodeTestResult> {
    signal?.throwIfAborted();
    const account = await owner();
    const workspace = await read(account);
    const document = workspace.documents[body.workflowId]?.document;
    if (!document || document.archived || body.definition.workflowId !== body.workflowId ||
        body.definition.revision !== body.baseRevision || document.definition.revision !== body.baseRevision) {
      throw new Error("本机工作流版本已变更，请刷新编辑器后重试。");
    }
    if (body.environmentRef !== "browser") throw new Error("请选择在此浏览器运行。");
    const node = body.definition.nodes.find(item => item.id === body.nodeId);
    if (!node) throw new Error("找不到当前要测试的节点。");
    const variables = workspace.configuration;
    const selected = variableEnvironmentId ?? variables?.defaultEnvironmentId;
    const environment = Object.fromEntries((variables?.variables ?? []).map(variable => [
      variable.key, selected ? variable.overrides[selected] ?? variable.value : variable.value,
    ]));
    const [models, connections] = await Promise.all([
      this.workflowModels(account, body.upstream?body.definition:{ ...body.definition, nodes: [node] }, {}), browserToolConnections(account),
    ]);
    const definitions = [body.upstream ? body.definition : { ...body.definition, nodes: [node] }];
    checkMcpBindings(definitions, connections);
    const { runPlan, approveRun } = await import("./runConsent");
    const input = { input: body.input, state: body.state };
    const plan = runPlan(definitions, input, models, connections.map(c => ({...c,url:browserToolUrl(account,c)})), account);
    const approval = await approveRun(plan);
    if (!approval || await owner() !== account) throw requestError(422, "CANCELLED", "已取消节点测试。");
    await pinFiles(input, signal);
    signal?.throwIfAborted();
    const mcp=new McpRun();
    const worker = new Worker(new URL("./browserWorkflow.worker.ts", import.meta.url), { type: "module" });
    return new Promise<WorkflowNodeTestResult>((resolve, reject) => {
      const requests = new Map<string, AbortController>();
      let finished = false;
      function finish(result?: WorkflowNodeTestResult, error?: unknown) {
        if (finished) return;
        finished = true;
        signal?.removeEventListener("abort", cancel);
        for (const request of requests.values()) request.abort();
        mcp.close(); worker.terminate();
        if (result) resolve(result);
        else reject(error ?? new Error("节点测试失败。"));
      }
      function cancel() { finish(undefined, signal?.reason); }
      signal?.addEventListener("abort", cancel, { once: true });
      worker.onerror = () => finish(undefined, new Error("浏览器执行器暂时无法启动。"));
      worker.onmessage = ({ data }) => {
        if (finished) return;
        if (data.type === "operation-cancel") { requests.get(data.id)?.abort(); return; }
        if (data.type === "tool" || data.type==="file") {
          const request = new AbortController();
          requests.set(data.id, request);
          void (data.type==="file"?operateFile(data.request,request.signal,approval):runBrowserTool(account, data.request as BrowserToolRequest, request.signal,approval,mcp,owner))
            .then(value => { if (!finished) worker.postMessage({ type: "operation-result", id: data.id, value }); })
            .catch(error => { if (error instanceof ApprovalMismatch) return finish(undefined, error); if (!finished) worker.postMessage({ type: "operation-result", id: data.id,
              ...operationError(error) }); })
            .finally(() => requests.delete(data.id));
        } else if (data.type === "result") finish(data.result as WorkflowNodeTestResult);
        else if (data.type === "error") finish(undefined, new Error(data.message));
      };
      worker.postMessage({ type: "test", body, environment, models, tools: connections.flatMap(connection => connection.tools) });
    });
  }

  async previewRun(definition:WorkflowDefinitionV2,input:JsonValue) {
    const account=await owner();
    return this.preparePlan(account,definition,freezeReferences(await read(account),definition),input).then(result=>result.plan);
  }
  private async preparePlan(account:string,root:WorkflowDefinitionV2,children:Record<string,WorkflowDefinitionV2>,input:JsonValue){
    const definitions=[root,...Object.values(children)];
    const models=await this.workflowModels(account,root,children);
    const connections=await browserToolConnections(account);
    checkMcpBindings(definitions,connections);
    const {checkHttpBindings}=await import("./browserTools");
    checkHttpBindings(account,definitions,connections);
    const {runPlan}=await import("./runConsent");
    const plan=runPlan(definitions,input,models,connections.map(c=>({...c,url:browserToolUrl(account,c)})),account);
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(approvalEpoch+"|"+plan.signature));
    return {models,plan:{...plan,signature:Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("")}};
  }

  async createRun(id: string, revision: number, input: JsonValue, environmentRef: string, key: string, launchContext?: WorkflowLaunchContext, variableEnvironmentId?: string, consent?:string, verifyInputs?:()=>Promise<void>) {
    const account = await owner();
    const snapshot = await this.get(id, revision);
    const workspace = await read(account);
    const definitions = freezeReferences(workspace, snapshot.definition);
    return this.launchSnapshot(account, workspace, snapshot, definitions, id, input, environmentRef, key, launchContext, variableEnvironmentId, consent, verifyInputs);
  }

  async trialSnapshot(snapshot: WorkflowDocumentV2, references: WorkflowDefinitionV2[], input: JsonValue) {
    const account = await owner();
    const definitions = Object.fromEntries(references.map(def => [def.workflowId + "@" + def.revision, def]));
    // Trial runs have their own local history. They never acquire an assignment launch context.
    return this.launchSnapshot(account, await read(account), snapshot, definitions,
      "submission-trial:" + snapshot.definition.workflowId, input, "browser", crypto.randomUUID());
  }

  private async launchSnapshot(account: string, workspace: AccountData, snapshot: WorkflowDocumentV2,
    definitions: Record<string, WorkflowDefinitionV2>, id: string, input: JsonValue, environmentRef: string,
    key: string, launchContext?: WorkflowLaunchContext, variableEnvironmentId?: string, consent?:string, verifyInputs?:()=>Promise<void>) {
    const revision = snapshot.definition.revision;
    const linked=Object.keys(launchContext?.outputInputs??{}).length>0;
    if(linked){
      const prior=Object.values(workspace.runs).find(entry=>entry.key===key)?.run;
      if(prior){
        if(prior.workflowId!==id || prior.revision!==revision || !sameWorkflowLaunch(prior.launchContext,launchContext))
          throw requestError(409,"INPUT_CHANGED","原请求的作品或引用版本已变化，请回到实践任务核对。");
        return {runId:prior.runId,revision,status:prior.status};
      }
      if(!verifyInputs)throw requestError(409,"INPUT_CHANGED","请回到实践任务核对引用版本后再运行。");
    }
    const {checkBrowserWorkflow} = await import("./executeBrowserWorkflow");
    const {models,plan}=await this.preparePlan(account,snapshot.definition,definitions,input);
    checkBrowserWorkflow(snapshot.definition, undefined, { definitions, tools: (await this.tools()).items, models });
    const {approveRun}=await import("./runConsent");
    const approval=await approveRun(plan,consent);
    if(!approval || await owner()!==account)throw requestError(422,"CANCELLED","已取消，本次未启动。");
    // The consent dialog may have stayed open after an input expired.
    // Only the original course scope can revalidate these bindings.
    if(linked && verifyInputs){
      try {await verifyInputs();}
      catch(error){throw requestError(409,"INPUT_CHANGED",error instanceof Error?error.message:"请重新核对引用版本。");}
      if(await owner()!==account)throw requestError(409,"CANCELLED","账号已切换，本次未启动。");
    }
    await pinFiles(input);
    const inputReuse = browserRunInput(input, [...Object.values(models).map(model => model.key ?? ""), ...browserToolCredentialValues(account)]);
    const variables = workspace.configuration;
    const selected = variableEnvironmentId ?? variables?.defaultEnvironmentId;
    const environment = Object.fromEntries((variables?.variables ?? []).map(variable => [variable.key, selected ? variable.overrides[selected] ?? variable.value : variable.value]));
    const runId = crypto.randomUUID();
    const createdAt = timestamp();
    const newRun: WorkflowRunV2 = { runId, workflowId: id, revision, status: "running", mode: "live", verification: "unverified",
      definitionHash: "", semanticHash: "", compileFingerprint: "langgraph-browser", environmentRef, environmentRevision: "1", policyVersion: "browser-1",
      lastSeq: 0, launchContext, createdAt, startedAt: createdAt, referenceCount: Object.keys(definitions).length };
    const data = await update(account, (previous) => {
      if (Object.values(previous.runs).some(entry => entry.key === key)) return previous;
      const retained = Object.fromEntries(Object.entries(previous.runs).filter(([, entry]) => entry.run.workflowId !== id || entry.run.status === "running" || entry.run.status === "waiting"));
      const previousRuns = Object.entries(previous.runs).filter(([, entry]) => entry.run.workflowId === id && entry.run.status !== "running" && entry.run.status !== "waiting")
        .sort(([, left], [, right]) => right.run.createdAt.localeCompare(left.run.createdAt)).slice(0, 19);
      return { ...previous, runs: { ...retained, ...Object.fromEntries(previousRuns), [runId]: { run: newRun, snapshot, steps: [], key, input, inputReuse, definitions, environment } } };
    });
    const existing = Object.values(data.runs).find(entry => entry.key === key)!;
    if (existing.run.runId !== runId) return { runId: existing.run.runId, revision: existing.run.revision, status: existing.run.status };
    await this.startWorker(account, existing, undefined, {approval,models,signature:plan.signature});
    return { runId, revision, status: "running" as const };
  }

  private async startWorker(account: string, local: LocalRun, answer?: JsonValue, launch?: {signature?:string;approval:import('./runConsent').RunApproval;models:Awaited<ReturnType<typeof resolveBrowserWorkflowModels>>}) {
    const { run:{runId}, snapshot, input, definitions, environment, checkpoint }=local;
    const [models,tools]=await Promise.all([
      launch?.models ?? this.workflowModels(account, snapshot.definition, definitions ?? {}), browserToolConnections(account).then(connections=>connections.flatMap(connection=>connection.tools)),
    ]);
    const mcp=new McpRun();
    const worker = new Worker(new URL("./browserWorkflow.worker.ts", import.meta.url), { type: "module" });
    const trace = new BrowserStepTrace(runId, local.steps, local.run.lastSeq);
    const requests=new Map<string,AbortController>();
    let writes = Promise.resolve();
    let complete = false;
    const persist = (patch: Partial<WorkflowRunV2>, extra: Partial<LocalRun> = {}) => {
      const snapshotSteps = [...trace.steps];
      const lastSeq = trace.lastSeq;
      writes = writes.then(async () => {
        await update(account, (current) => {
          const stored = current.runs[runId];
          return stored ? { ...current, runs: { ...current.runs, [runId]: { ...stored, ...extra, run: { ...stored.run, ...patch, lastSeq }, steps: snapshotSteps } } } : current;
        });
      });
      void writes.catch(() => { mcp.close(); worker.terminate(); this.workers.delete(runId); });
    };
    const finish = (status: WorkflowRunV2["status"], patch: Partial<WorkflowRunV2> = {}, extra: Partial<LocalRun> = {}) => {
      if (complete) return;
      complete = true;
      for(const request of requests.values()) request.abort();
      requests.clear();
      mcp.close(); worker.terminate();
      if (status !== "waiting") trace.closeActive(status === "cancelled" ? "cancelled" : "interrupted");
      persist({ ...patch, status, finishedAt: status==="waiting" ? undefined : timestamp() },extra);
      void writes.finally(() => this.workers.delete(runId)).catch(() => undefined);
    };
    this.workers.set(runId, { worker, account, cancel: () => finish("cancelled") });
    worker.onmessage = ({ data }) => {
      if (complete) return;
      if(data.type==="operation-cancel") { requests.get(data.id)?.abort(); return; }
      if(data.type==="tool" || data.type==="memory" || data.type==="file") {
        const request=new AbortController();
        requests.set(data.id,request);
        const operation=data.type==="file"?operateFile(data.request,request.signal,launch?.approval):data.type==="tool" ? runBrowserTool(account,data.request as BrowserToolRequest,request.signal,launch?.approval,mcp,owner) : operateMemory(account,data.request as BrowserMemoryRequest);
        void operation.then(value=>{if(!complete)worker.postMessage({type:"operation-result",id:data.id,value});})
          .catch(cause => {
            if (complete) return;
            if (cause instanceof ApprovalMismatch) return finish("failed", {error:{code:"APPROVAL_CHANGED",message:cause.message}});
            worker.postMessage({ type: "operation-result", id: data.id,
              ...operationError(cause),
            });
          })
          .finally(()=>requests.delete(data.id));
        return;
      }
      if (data.type === "step-start") {
        trace.start(data.step);
        persist({});
      } else if (data.type === "visit") {
        const visit = data.visit as BrowserWorkflowVisit;
        trace.finish(visit.stepId, "success", { ...(visit.recovery?{recovery:visit.recovery}:{}), modelUsage: visit.modelUsage, input: visit.input,
          output: visit.tokens === undefined ? visit.output : { ...visit.output, usageTokens: visit.tokens } });
        persist({});
      } else if(data.type==="waiting") {
        const waitExpiresAt=new Date(Date.now()+(snapshot.definition.policy.authoring?.waitTimeoutMs ?? 7*24*3600*1000)).toISOString();
        if(launch){
          const until=Date.now()+30*60_000;
          this.pausedApprovals.set(runId,{signature:launch.signature,until});
          setTimeout(()=>{if(this.pausedApprovals.get(runId)?.until===until)this.pausedApprovals.delete(runId)},30*60_000);
        }
        finish("waiting",{threadId:runId},{checkpoint:data.checkpoint as BrowserCheckpoint,waitExpiresAt});
      } else if (data.type === "result") finish("success", { output: data.result.output, finalState: data.result.state });
      else if (data.type === "error") {
        const error: WorkflowExecutionError = { code: "BROWSER_EXECUTION_FAILED", message: data.message, httpStatus: data.httpStatus };
        const failure = data.failure as Pick<BrowserWorkflowVisit, "stepId" | "nodeId" | "graphPath" | "input"> | undefined;
        if (failure) {
          const { stepId, nodeId, graphPath, input } = failure;
          const step = trace.finish(stepId, "failed", { input, error });
          Object.assign(error, { nodeId, graphPath, invocation: step?.invocation });
        }
        finish("failed", { error });
      }
      else if (data.type === "cancelled") finish("cancelled");
    };
    worker.onerror = () => finish("failed", { error: { code: "BROWSER_WORKER_FAILED", message: "浏览器执行器暂时无法启动。" } });
    worker.postMessage({ type: "run", definition: snapshot.definition, input, models, environment, definitions, tools, checkpoint, answer });
  }

  private async localRun(id: string) {
    const entry = (await read(await owner())).runs[id];
    if (!entry) throw requestError(404, "NOT_FOUND", "本机未找到此运行。");
    return entry;
  }
  private presentRun(entry: LocalRun, secrets: readonly string[] = []): WorkflowRunV2 {
    const { run } = entry;
    const status = run.status === "running" && !this.workers.has(run.runId) ? "cancelled" : run.status;
    return { ...run, status, inputReuse: entry.inputReuse ?? browserRunInput(entry.input, secrets) };
  }

  async run(id: string) {
    const entry = await this.localRun(id);
    if (entry.inputReuse) return this.presentRun(entry);
    const account = await owner();
    const models = await this.workflowModels(account, entry.snapshot.definition, entry.definitions ?? {}).catch(() => null);
    return this.presentRun(entry, [...Object.values(models ?? {}).map(model => model.key ?? ""), ...browserToolCredentialValues(account)]);
  }
  async runReferences(id: string): Promise<RunReferenceSnapshot> {
    return browserRunReferences(await this.localRun(id));
  }
  async revisions(id: string) {
    const value = (await read(await owner())).documents[id];
    if (!value) throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
    const { definition } = value.document;
    return { items: [definition,...(value.previous??[]).map(entry=>entry.definition).reverse()].map(item=>({ revision: item.revision, name: item.name, createdAt: value.updatedAt, definitionHash: "", availability: "available" as const })) };
  }
  async taskDefinition(id:string,revision?:number) {
    const data=await read(await owner())
    const document=savedDocument(data,id,revision)
    if(!document||document.archived||data.documents[id]?.document.archived)throw Error("本机未找到该工作流，请重新选择作品。")
    return {document,references:Object.values(freezeReferences(data,document.definition))}
  }
  async classRun(runId:string,caseId:string,context:WorkflowLaunchContext) {
    const {run,snapshot,input,steps,definitions}=await this.localRun(runId);
    if(run.status!=="success" || run.mode!=="live" || !run.finishedAt ||
      !sameWorkflowLaunch(run.launchContext,{...context,caseId}))
      throw requestError(409,"CLASS_RUN_CONTEXT","请从本项作业打开工作流并完成运行。");
    return {caseId,runId,startedAt:run.startedAt??run.createdAt,finishedAt:run.finishedAt,input,output:run.output??null,document:snapshot,steps,references:Object.values(definitions??{})};
  }
  async runSnapshot(id: string) { return (await this.localRun(id)).snapshot; }
  async history(id: string) {
    const account = await owner();
    const data = await read(account);
    const entries = Object.values(data.runs).filter(entry => entry.run.workflowId === id)
      .sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt));
    const legacyGraphs = entries.filter(entry => !entry.inputReuse).flatMap(entry => [entry.snapshot.definition, ...Object.values(entry.definitions ?? {})]);
    const models = legacyGraphs.length
      ? await resolveBrowserWorkflowModels(account, browserModelBindings(legacyGraphs)).catch(() => null) : null;
    const secrets = [...Object.values(models ?? {}).map(model => model.key ?? ""), ...browserToolCredentialValues(account)];
    return { items: entries.map(entry => this.presentRun(entry, secrets)) };
  }
  async activeAssignmentRun(id: string, courseId: string, assignmentId: string) {
    const history = await this.history(id);
    return { items: history.items.filter(run => run.launchContext?.courseId === courseId && run.launchContext.assignmentId === assignmentId).slice(0, 1) };
  }
  async steps(runId: string) { return { items: (await this.localRun(runId)).steps }; }
  async events(runId: string, afterSeq = 0) {
    const { steps, run } = await this.localRun(runId);
    return { events: browserStepEvents(steps, run.createdAt, afterSeq), nextSeq: run.lastSeq, hasMore: false, status: run.status };
  }
  async observe(runId: string, afterSeq: number) {
    const entry = await this.localRun(runId);
    const run = entry.inputReuse ? this.presentRun(entry) : await this.run(runId);
    const events = browserStepEvents(entry.steps, run.createdAt, afterSeq);
    return { run, page: { events, nextSeq: entry.run.lastSeq, hasMore: false, status: run.status }, detail: { items: entry.steps } };
  }
  async cancel(id: string) {
    const account = await owner();
    this.pausedApprovals.delete(id);
    const current = this.workers.get(id);
    if (current?.account === account) current.cancel();
    else await update(account, data => {
      const entry=data.runs[id];
      if (entry?.run.status !== "waiting") return data;
      const trace = new BrowserStepTrace(id, entry.steps, entry.run.lastSeq);
      trace.closeActive("cancelled");
      return { ...data, runs: { ...data.runs, [id]: { ...entry, steps: trace.steps,
        run: { ...entry.run, status: "cancelled", lastSeq: trace.lastSeq, finishedAt: timestamp() } } } };
    });
    return { status: (await this.run(id)).status };
  }
}
