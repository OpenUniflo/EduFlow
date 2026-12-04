import { createEditorV2 } from "../domain/v2/factory";
import { apiRequest as sharedApiRequest, ApiRequestError } from "@/shared/api/apiClient";
import { supabaseClient } from "@/shared/api/supabaseClient";
import { readAccountData, updateAccountData } from "@/shared/browser/accountStore";
import { readBrowserModelConfiguration } from "@/shared/browser/modelClient";
import { WorkflowApiV2 } from "../repository/v2/WorkflowApiV2";
import type {
  EditorDocumentV2, JsonValue, TransformOperations, WorkflowCompileResult, WorkflowConfiguration, WorkflowDefinitionV2,
  WorkflowDocumentV2, WorkflowEnvironment, WorkflowEvaluation, WorkflowEventV2, WorkflowLaunchContext, WorkflowLibraryQuery, WorkflowRunV2,
  WorkflowReferenceBlock, WorkflowReferenceItem, WorkflowStepV2, WorkflowSummaryV2, WorkflowTemplateBinding, WorkflowThreadV2, WorkflowTool,
} from "../domain/v2/types";
import { browserWorkflowCapabilities, validateBrowserAnswer, type BrowserCheckpoint, type BrowserMemoryRequest, type BrowserWorkflowVisit } from "./executeBrowserWorkflow";
import { fixedReferenceIssue, MAX_WORKFLOW_REFERENCE_DEPTH, workflowReferenceUsages } from "../domain/v2/workflowReferences";
import { applyCapabilityBindings, templateToolCompatible, unresolvedCapabilities, type CapabilityBinding } from "../domain/v2/connectionReferences";
import { browserToolConnections, runBrowserTool } from "./browserTools";
import type { BrowserToolRequest } from "./browserToolTypes";
import type { RunReferenceSnapshot } from "../domain/v2/runReferences";

type LocalDocument = { document: WorkflowDocumentV2; updatedAt: string; createdAt: string; previous?: WorkflowDocumentV2[] };
type LocalRun = { run: WorkflowRunV2; snapshot: WorkflowDocumentV2; steps: WorkflowStepV2[]; input: JsonValue; key: string;
  definitions?: Record<string, WorkflowDefinitionV2>; environment?: Record<string, JsonValue>; checkpoint?: BrowserCheckpoint; waitExpiresAt?: string };
type AccountData = { documents: Record<string, LocalDocument>; runs: Record<string, LocalRun>; configuration?: WorkflowConfiguration };

const empty = (): AccountData => ({ documents: {}, runs: {} });
const area = "workflows";
const requestError = (status: number, code: string, message: string) => new ApiRequestError(code, message, status);

async function owner() {
  const { data } = await supabaseClient.auth.getSession();
  if (!data.session?.user.id) throw requestError(401, "UNAUTHORIZED", "请重新登录。");
  return data.session.user.id;
}

async function read(account: string) { return await readAccountData<AccountData>(account, area) ?? empty(); }
async function update(account: string, change: (data: AccountData) => AccountData) {
  return updateAccountData<AccountData>(account, area, (current) => change(current ?? empty()));
}
const timestamp = () => new Date().toISOString();

const objectSchema = (properties: Record<string, JsonValue>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false } as const);
const value = objectSchema({ value: {} });
const operations: TransformOperations = {
  "core.identity": { inputSchema: value, outputSchema: value },
  "core.add": { inputSchema: objectSchema({ left: { type: "number" }, right: { type: "number" } }), outputSchema: value },
  "core.concat": { inputSchema: objectSchema({ values: { type: "array", items: { type: "string" } }, separator: { type: "string" } }, ["values"]), outputSchema: value },
  "core.record": { inputSchema: { type: "object" }, outputSchema: { type: "object" } },
  "core.firstDefined": { inputSchema: objectSchema({ first: {}, second: {} }), outputSchema: value },
  "core.decodeObject": { inputSchema: objectSchema({ value: { type: "string" } }), outputSchema: { type: "object" } },
  "core.message": { inputSchema: objectSchema({ text:{type:"string"},role:{type:"string",enum:["system","user"]} },["text"]),outputSchema:objectSchema({messages:{type:"array"}}) },
  "core.reopenTextFields": { inputSchema: objectSchema({ values:{type:"object"}, fields:{type:"array",items:{type:"string"}}, fieldMap:{type:"object"} }), outputSchema:objectSchema({values:{type:"object"}}) },
};

function summarize(entry: LocalDocument): WorkflowSummaryV2 {
  const { definition, archived } = entry.document;
  return { workflowId: definition.workflowId, name: definition.name, description: definition.description, revision: definition.revision,
    archived, nodeCount: definition.nodes.length, updatedAt: entry.updatedAt, nodes: definition.nodes.map(({ id, label, type }) => ({ id, label, type })) };
}

export function bindBrowserWorkflowModel(definition: WorkflowDefinitionV2, model: string | undefined): WorkflowDefinitionV2 {
  if (!model) return definition;
  return { ...definition, nodes: definition.nodes.map(node => node.type === "core.llm" ? {
    ...node, config: { ...node.config, providerRef: "browser-model", modelRef: model },
  } : node) };
}


function savedDocument(data: AccountData, id: string, revision?: number) {
  const entry=data.documents[id];
  if(!entry) return undefined;
  if(revision===undefined || entry.document.definition.revision===revision) return entry.document;
  return entry.previous?.find(item=>item.definition.revision===revision)
    ?? Object.values(data.runs).find(item=>item.run.workflowId===id && item.run.revision===revision)?.snapshot;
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

const checkpointNamespace = (path: string[]) => path.length ? encodeURIComponent(JSON.stringify(path)) : "";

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
  private readonly workers = new Map<string, { worker: Worker; account: string; cancel: () => void }>();

  async list() {
    const data = await read(await owner());
    return { items: Object.values(data.documents).map(summarize).filter(item => !item.archived) };
  }

  async listPage(query: WorkflowLibraryQuery) {
    const { items } = await this.list();
    const search = query.search.trim().toLocaleLowerCase();
    const matches = items.filter(item => query.scope !== "course" && (!search || (item.name + " " + item.description).toLocaleLowerCase().includes(search)));
    matches.sort((a, b) => query.sort === "name" ? a.name.localeCompare(b.name) : (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    return { items: matches.slice((query.page - 1) * query.pageSize, query.page * query.pageSize), total: matches.length, page: query.page, pageSize: query.pageSize };
  }

  async get(id: string, revision?: number) {
    const data = await read(await owner());
    const current = data.documents[id]?.document;
    if (current && (revision === undefined || revision === current.definition.revision)) return current;
    const saved = savedDocument(data, id, revision);
    if (saved) return saved;
    throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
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
        document: { definition: { ...definition, revision }, editor: { ...editor, editorRevision: baseEditorRevision + 1, definitionRevision: revision }, structuralValidity: true } } } };
    });
    return { workflowId: id, revision: result.documents[id].document.definition.revision, editorRevision: result.documents[id].document.editor.editorRevision };
  }

  async saveEditor(editor: EditorDocumentV2, baseEditorRevision: number) {
    const current = await this.get(editor.workflowId);
    return this.save(current.definition, editor, current.definition.revision, baseEditorRevision);
  }
  async useTemplate(templateId: string, options: {name?: string; fresh?: boolean; creationId?: string; environmentRef?: string; bindings?: WorkflowTemplateBinding[]} = {}) {
    const details = await super.template(templateId, "course").catch(async () => super.template(templateId, "starter"));
    const account = await owner();
    const [model, connections] = await Promise.all([readBrowserModelConfiguration(account), browserToolConnections(account)]);
    const initial = bindBrowserWorkflowModel({ ...details.definition, name: options.name?.trim() || details.name }, model?.model);
    const requirements = unresolvedCapabilities(details.definition);
    const bindings = (options.bindings ?? []).map((selection): CapabilityBinding => {
      const requirement = requirements.find(item => item.nodeId === selection.nodeId && item.field === selection.field
        && JSON.stringify(item.graphPath) === JSON.stringify(selection.graphPath));
      if (!requirement || selection.componentId || options.environmentRef !== "browser") {
        throw requestError(409, "BROWSER_TEMPLATE_BINDING_INVALID", "此模板连接与当前浏览器的节点配置不匹配。");
      }
      if (requirement.kind === "provider") {
        if (!model || selection.reference !== "browser-model" || selection.modelRef !== model.model) {
          throw requestError(409, "BROWSER_TEMPLATE_MODEL_MISSING", "模型设置已变更，请重新选择本机模型。");
        }
        return { ...requirement, reference: selection.reference, modelRef: model.model };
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
      return { ...data, documents: Object.fromEntries(Object.entries(data.documents).filter(([key]) => key !== id)),
        runs: Object.fromEntries(Object.entries(data.runs).filter(([, item]) => item.run.workflowId !== id)) };
    });
    return { ok: true };
  }

  async remove(id: string, revision: number) { return this.retireDocument(id, revision, false); }
  async archive(id: string, revision: number) { return this.retireDocument(id, revision, true); }
  async restoreCloudDocument(document: WorkflowDocumentV2) {
    const account = await owner();
    const id = document.definition.workflowId;
    await update(account, (data) => ({
      ...data, documents: { ...data.documents, [id]: { document, updatedAt: timestamp(), createdAt: data.documents[id]?.createdAt ?? timestamp() } },
    }));
  }

  async importCloudDocuments() {
    const account = await owner();
    const { items } = await sharedApiRequest<{ items: { workflow_id: string; document: WorkflowDocumentV2; version: number }[] }>("/api/workflows?resource=browser-drafts");
    await update(account, (data) => {
      const documents = { ...data.documents };
      for (const entry of items) {
        if (!documents[entry.workflow_id]) documents[entry.workflow_id] = { document: entry.document, updatedAt: timestamp(), createdAt: timestamp() };
      }
      return { ...data, documents };
    });
    await Promise.all(items.map((entry) => updateAccountData<{enabled: boolean; version: number}>(account, `workflow-sync:${entry.workflow_id}`, previous => previous ?? { enabled: false, version: entry.version })));
    return items.length;
  }

  async configuration() {
    return (await read(await owner())).configuration ?? { revision: 0, variables: [], environments: [], defaultEnvironmentId: null };
  }
  async saveConfiguration(config: WorkflowConfiguration) {
    const data = await update(await owner(), current => ({ ...current, configuration: { ...config, revision: config.revision + 1 } }));
    return data.configuration!;
  }
  async capabilities() { return { operations }; }
  async environments() {
    const configured = await readBrowserModelConfiguration(await owner());
    const env: WorkflowEnvironment = { environmentRef: "browser", environmentRevision: "1", name: "在此浏览器运行",
      capabilities: [...browserWorkflowCapabilities],
      providers: configured ? [{ ref: "browser-model", name: "本机配置的模型", origin: "user", modelRefs: [configured.model] }] : [], connectors: [] };
    return { items: [env] };
  }
  async tools() { return { items: (await browserToolConnections(await owner())).flatMap(item => item.tools) }; }
  async extensions<T>() { return { connections: [], functions: [] } as T; }
  async references(id: string, revision?: number) {
    const account = await owner();
    const data = await read(account);
    const graph = (await this.get(id, revision)).definition;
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
    const data=await update(account,previous=>{
      const entry=previous.runs[id];
      if(!entry || entry.run.status!=="waiting" || entry.checkpoint?.waiting?.id!==checkpointId) throw requestError(409,"WAIT_EXPIRED","该确认已提交或失效。");
      if(entry.waitExpiresAt && Date.parse(entry.waitExpiresAt)<=Date.now()) throw requestError(409,"WAIT_EXPIRED","此确认已过期。");
      if(!Object.prototype.hasOwnProperty.call(responses,checkpointId)) throw requestError(400,"INVALID_INTERRUPT_RESPONSE","请填写当前确认表单。");
      validateBrowserAnswer(entry.checkpoint,responses[checkpointId]);
      return {...previous,runs:{...previous.runs,[id]:{...entry,run:{...entry.run,status:"running",finishedAt:undefined}}}};
    });
    await this.startWorker(account,data.runs[id],responses[checkpointId]);
    return {runId:id,revision:data.runs[id].run.revision,status:"running" as const,historyExpired:false};
  }
  async cancelThread(id:string) { await this.cancel(id); return {ok:true}; }
  async evaluations(runId: string) { return { items: [] as WorkflowEvaluation[], runStatus: (await this.run(runId)).status, runId }; }
  async evaluationConfig(id: string) {
    return { config: { workflowId: id, version: 0, enabled: false, goal: "", criteria: [], providerRef: "", modelRef: "", environmentRef: "browser", updatedAt: "" } };
  }

  async validateDraft(definition: WorkflowDefinitionV2, _environmentRef: string, _input: JsonValue | undefined, generation: number): Promise<WorkflowCompileResult> {
    const { checkBrowserWorkflow } = await import("./executeBrowserWorkflow");
    try {
      const account = await owner();
      const [workspace, model, connections] = await Promise.all([
        read(account), readBrowserModelConfiguration(account), browserToolConnections(account),
      ]);
      checkBrowserWorkflow(definition, model, {
        definitions: freezeReferences(workspace, definition), tools: connections.flatMap(connection => connection.tools),
      });
      return { valid: true, diagnostics: [], requiredCapabilities: [], draftGeneration: generation, checks: { structure: true, environment: true, input: "unchecked" } };
    } catch (error) {
      return { valid: false, diagnostics: [{ code: "BROWSER_UNAVAILABLE", severity: "error", message: error instanceof Error ? error.message : "当前配置无法在浏览器运行。" }],
        requiredCapabilities: [], draftGeneration: generation, checks: { structure: false, environment: false, input: "unchecked" } };
    }
  }

  async createRun(id: string, revision: number, input: JsonValue, environmentRef: string, key: string, launchContext?: WorkflowLaunchContext, variableEnvironmentId?: string) {
    const account = await owner();
    const snapshot = await this.get(id, revision);
    const workspace = await read(account);
    const definitions = freezeReferences(workspace, snapshot.definition);
    const {checkBrowserWorkflow} = await import("./executeBrowserWorkflow");
    checkBrowserWorkflow(snapshot.definition, await readBrowserModelConfiguration(account), { definitions, tools:(await this.tools()).items });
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
      return { ...previous, runs: { ...retained, ...Object.fromEntries(previousRuns), [runId]: { run: newRun, snapshot, steps: [], key, input, definitions, environment } } };
    });
    const existing = Object.values(data.runs).find(entry => entry.key === key)!;
    if (existing.run.runId !== runId) return { runId: existing.run.runId, revision: existing.run.revision, status: existing.run.status };
    await this.startWorker(account, existing);
    return { runId, revision, status: "running" as const };
  }

  private async startWorker(account: string, local: LocalRun, answer?: JsonValue) {
    const { run:{runId}, snapshot, input, definitions, environment, checkpoint }=local;
    const [configuration,tools]=await Promise.all([
      readBrowserModelConfiguration(account), browserToolConnections(account).then(connections=>connections.flatMap(connection=>connection.tools)),
    ]);
    const worker = new Worker(new URL("./browserWorkflow.worker.ts", import.meta.url), { type: "module" });
    const steps: WorkflowStepV2[] = [...local.steps];
    const requests=new Map<string,AbortController>();
    let writes = Promise.resolve();
    let complete = false;
    const persist = (patch: Partial<WorkflowRunV2>, extra: Partial<LocalRun> = {}) => {
      const snapshotSteps = [...steps];
      writes = writes.then(async () => {
        await update(account, (current) => {
          const stored = current.runs[runId];
          return stored ? { ...current, runs: { ...current.runs, [runId]: { ...stored, ...extra, run: { ...stored.run, ...patch }, steps: snapshotSteps } } } : current;
        });
      });
      void writes.catch(() => { worker.terminate(); this.workers.delete(runId); });
    };
    const finish = (status: WorkflowRunV2["status"], patch: Partial<WorkflowRunV2> = {}, extra: Partial<LocalRun> = {}) => {
      if (complete) return;
      complete = true;
      for(const request of requests.values()) request.abort();
      requests.clear();
      worker.terminate();
      persist({ ...patch, status, finishedAt: status==="waiting" ? undefined : timestamp(), lastSeq: steps.length },extra);
      void writes.finally(() => this.workers.delete(runId)).catch(() => undefined);
    };
    this.workers.set(runId, { worker, account, cancel: () => finish("cancelled") });
    worker.onmessage = ({ data }) => {
      if (complete) return;
      if(data.type==="operation-cancel") { requests.get(data.id)?.abort(); return; }
      if(data.type==="tool" || data.type==="memory") {
        const request=new AbortController();
        requests.set(data.id,request);
        const operation=data.type==="tool" ? runBrowserTool(account,data.request as BrowserToolRequest,request.signal) : operateMemory(account,data.request as BrowserMemoryRequest);
        void operation.then(value=>{if(!complete)worker.postMessage({type:"operation-result",id:data.id,value});})
          .catch(cause=>{if(!complete)worker.postMessage({type:"operation-result",id:data.id,error:cause instanceof Error?cause.message:"本机工具运行失败。"});})
          .finally(()=>requests.delete(data.id));
        return;
      }
      if (data.type === "visit") {
        const visit = data.visit as BrowserWorkflowVisit;
        steps.push({ stepId: crypto.randomUUID(), runId, nodeId: visit.nodeId, invocation: steps.length + 1, attempt: 1,
          status: "success", input: visit.input, output: visit.tokens === undefined ? visit.output : { ...visit.output, usageTokens: visit.tokens },
          graphPath:visit.graphPath, finishedAt: timestamp() });
        persist({ lastSeq: steps.length });
      } else if(data.type==="waiting") {
        const waitExpiresAt=new Date(Date.now()+(snapshot.definition.policy.authoring?.waitTimeoutMs ?? 7*24*3600*1000)).toISOString();
        finish("waiting",{threadId:runId},{checkpoint:data.checkpoint as BrowserCheckpoint,waitExpiresAt});
      } else if (data.type === "result") finish("success", { output: data.result.output, finalState: data.result.state });
      else if (data.type === "error") finish("failed", { error: { code: "BROWSER_EXECUTION_FAILED", message: data.message } });
      else if (data.type === "cancelled") finish("cancelled");
    };
    worker.onerror = () => finish("failed", { error: { code: "BROWSER_WORKER_FAILED", message: "浏览器执行器暂时无法启动。" } });
    worker.postMessage({ type: "run", definition: snapshot.definition, input, configuration, environment, definitions, tools, checkpoint, answer });
  }

  private async localRun(id: string) {
    const entry = (await read(await owner())).runs[id];
    if (!entry) throw requestError(404, "NOT_FOUND", "本机未找到此运行。");
    return entry;
  }
  async run(id: string) {
    const { run } = await this.localRun(id);
    return run.status === "running" && !this.workers.has(id) ? { ...run, status: "cancelled" as const } : run;
  }
  async runReferences(id: string): Promise<RunReferenceSnapshot> {
    const { run, definitions, snapshot } = await this.localRun(id);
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
  async revisions(id: string) {
    const value = (await read(await owner())).documents[id];
    if (!value) throw requestError(404, "NOT_FOUND", "本机没有此工作流。");
    const { definition } = value.document;
    return { items: [definition,...(value.previous??[]).map(entry=>entry.definition).reverse()].map(item=>({ revision: item.revision, name: item.name, createdAt: value.updatedAt, definitionHash: "", availability: "available" as const })) };
  }
  async runSnapshot(id: string) { return (await this.localRun(id)).snapshot; }
  async history(id: string) {
    const data = await read(await owner());
    const items = Object.values(data.runs).map(entry => entry.run).filter(run => run.workflowId === id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(run => run.status === "running" && !this.workers.has(run.runId) ? { ...run, status: "cancelled" as const } : run);
    return { items };
  }
  async activeAssignmentRun(id: string, courseId: string, assignmentId: string) {
    const history = await this.history(id);
    return { items: history.items.filter(run => run.launchContext?.courseId === courseId && run.launchContext.assignmentId === assignmentId).slice(0, 1) };
  }
  async steps(runId: string) { return { items: (await this.localRun(runId)).steps }; }
  async events(runId: string, afterSeq = 0) {
    const { steps, run } = await this.localRun(runId);
    const events: WorkflowEventV2[] = steps.flatMap((step, index) => index + 1 > afterSeq ? [{
      protocolVersion: "1", eventId: step.stepId, runId, seq: index + 1, type: "step.completed", nodeId: step.nodeId,
      stepId: step.stepId, payload: step.output ?? null, occurredAt: step.finishedAt ?? run.createdAt,
    }] : []);
    return { events, nextSeq: steps.length, hasMore: false, status: run.status };
  }
  async observe(runId: string, afterSeq: number) {
    return { run: await this.run(runId), page: await this.events(runId, afterSeq), detail: await this.steps(runId) };
  }
  async cancel(id: string) {
    const account = await owner();
    const current = this.workers.get(id);
    if (current?.account === account) current.cancel();
    else await update(account, data => {
      const entry=data.runs[id];
      return entry?.run.status==="waiting" ? {...data,runs:{...data.runs,[id]:{...entry,run:{...entry.run,status:"cancelled",finishedAt:timestamp()}}}}:data;
    });
    return { status: (await this.run(id)).status };
  }
}
