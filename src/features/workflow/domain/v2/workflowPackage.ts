import {hintsFor,matchesHint,resourceHintSchema,type ResourceHint} from "./portableResources.js";
import { z } from "zod";
import { parseResultPresentation } from "../../../../shared/workflow/resultPresentation.js";
import { authoringNodeTypes, nodeAuthoring } from "./authoring.js";
import { fixedDrafts, workflowDocumentIdentity } from "./browserDraftDependencies.js";
import { variableReferences } from "./dataFlow.js";
import { nodeTypesV2 } from "./factory.js";
import { refs } from "./files.js";
import { currentNodeTypeVersion } from "./nodeVersions.js";
import { definitionSchemaV2 } from "./schema.js";
import { validateWorkflowDraft } from "./validation.js";
import { referenceMappingIssues } from "./workflowReferenceMapping.js";
import { workflowReferenceInNode } from "./workflowReferences.js";
import { templateToolCompatible } from "./connectionReferences.js";
import type { WorkflowDocumentV2, WorkflowEnvironment, WorkflowNodeV2, WorkflowTool } from "./types.js";

export const maxPackageBytes = 8 * 1024 * 1024;
const known = new Set([...nodeTypesV2,...authoringNodeTypes].map(n=>n.type));
const marker = "eflow:pending:";
const coord = z.number().finite().min(-1e7).max(1e7);
const point = z.object({x:coord,y:coord});
const port = z.object({side:z.enum(["left","right","top","bottom"]),offset:z.number().finite()});
const identifier = z.string().min(1).max(256).refine(v=>!(v in Object.prototype) && v!=="prototype");
const layout = z.object({
  schemaVersion:z.literal(1),workflowId:z.string(),definitionRevision:z.number().int(),editorRevision:z.number().int(),
  nodes:z.record(identifier,point.extend({width:z.number().positive().optional(),height:z.number().positive().optional(),collapsed:z.boolean().optional()})),
  edges:z.record(identifier,z.object({sourceHandle:z.string().optional(),targetHandle:z.string().optional(),routing:z.object({
    version:z.literal(1),mode:z.enum(["auto","manual"]),source:port.optional(),target:port.optional(),points:z.array(point).max(256).optional()
  }).optional()})),
  resultPresentation:z.unknown().transform(parseResultPresentation).optional()
});
const docSchema = z.object({definition:definitionSchemaV2,editor:layout,resourceHints:z.array(resourceHintSchema).max(1000).optional()});
const format = "eduflow.workflow";
const envelope = z.object({format:z.literal(format),version:z.union([z.literal(1),z.literal(2)]),root:docSchema,children:z.array(docSchema).max(100)}).strict();
export type WorkflowPackage = {format:typeof format;version:1|2;root:WorkflowDocumentV2;children:WorkflowDocumentV2[]};
export type PackChoice = {ref:string;model?:string;digest?:string;label:string};
type Usage = {node:WorkflowNodeV2;parent:string;hint?:ResourceHint;index?:number};
export type PackNeed = {key:string;kind:"model"|"tool";uses:Usage[]};

const localPath=/(?:file:\/\/|(?:^|[\s"'=(])(?:\/(?:Users|home|private|var\/folders|Volumes)\/|[A-Z]:[\\/]))/i;
const privateHost=/^(?:localhost\.?$|.+\.(?:local|internal)$|(?:0|127|10)\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|\[(?:::1?\]|f[cd]|fe[89ab]|::ffff:))/i;
function checkAddress(text:string){
  if(localPath.test(text))throw Error("请移除工作流中的本机文件路径，改为运行时上传。");
  for(const [address] of text.matchAll(/(?:https?|wss?):\/\/[^\s"'<>]+/gi)){
    let url:URL;
    try{url=new URL(address)}catch{continue}
    if(url.username||url.password||privateHost.test(url.hostname)||[...url.searchParams.keys()].some(key=>/token|signature|credential|api[_-]?key|password|secret/i.test(key)))
      throw Error("请移除私有地址或带认证信息的链接，在资源中心配置连接。");
  }
}
function guard(value:unknown,depth=0){
  if(typeof value==="string")checkAddress(value);
  if(depth>64)throw Error("工作流文件嵌套过深。");
  if(value && typeof value==="object") for(const [key,child] of Object.entries(value)){
    if(["__proto__","constructor","prototype"].includes(key))throw Error("工作流文件包含无效字段。");
    checkAddress(key);
    guard(child,depth+1);
  }
}

export function packageDocuments(pack:WorkflowPackage){return [pack.root,...pack.children]}
export function packageVariables(pack:WorkflowPackage){
  return [...new Set(packageDocuments(pack).flatMap(d=>variableReferences(d.definition).map(v=>v.key)))];
}
function validate(doc:WorkflowDocumentV2){
  const {definition:d,editor:e}=doc;
  if(d.workflowId!==e.workflowId || d.revision!==e.definitionRevision || d.nodes.length>300 || d.transitions.length>1200 ||
    !d.nodes.some(n=>n.id===d.entryNodeId && n.type==="core.start") || !d.nodes.some(n=>n.type==="core.end") ||
    new Set(d.transitions.map(t=>t.id)).size!==d.transitions.length || d.transitions.some(t=>!identifier.safeParse(t.id).success))
    throw Error("请检查「"+d.name+"」的版本、入口、结束节点或连线。");
  if(refs(doc).length)throw Error("请移除「"+d.name+"」中固定的个人文件，改为运行时提供。");
  for(const n of d.nodes){
    if(n.type==="core.file_parse") throw Error("「"+n.label+"」使用已下线的内置文件解析，请改用 MCP、API 或多模态模型后重新导出。");
    const a=nodeAuthoring(n);
    if(!identifier.safeParse(n.id).success || !known.has(n.type) || currentNodeTypeVersion(n.type)!==n.typeVersion ||
      n.config.graph || n.config.agent || a.errorHandler || a.command?.enabled || (a.interrupt && n.type!=="core.confirm"))
      throw Error("「"+n.label+"」的节点版本或执行规则不受支持。");
    if(n.type==="core.function" && (n.config.functionRef || n.config.implementation!=="code" || n.config.language!=="javascript" || typeof n.config.code!=="string"))
      throw Error("「"+n.label+"」需要改用本机支持的 JavaScript 函数后再分享。");
    if(n.type==="core.subgraph" && workflowReferenceInNode(n)?.environmentRef!=="browser")
      throw Error("「"+n.label+"」需要指定本机子流程版本。");
    if(n.type==="core.router" && !Array.isArray(n.config.cases))throw Error("请检查「"+n.label+"」的路由条件。");
    if(n.config.allowedToolRefs!==undefined && (!Array.isArray(n.config.allowedToolRefs)||n.config.allowedToolRefs.some(r=>typeof r!=="string")))throw Error("工具列表无效。");
  }
  const issue=validateWorkflowDraft(d).find(x=>x.severity==="error");
  if(issue)throw Error(d.name+" · "+issue.message);
}

// Use package-local identities both on export and on reading an untrusted file.
// The same revision is copied once, even if it has several callers.
export function remapDocuments(pack:WorkflowPackage, ids:string[]){
  const docs=packageDocuments(pack);
  const byKey=new Map(docs.map((doc,i)=>[workflowDocumentIdentity(doc),ids[i]]));
  for(const [i,{definition:d,editor:e}] of docs.entries()){
    for(const n of d.nodes){
      const r=workflowReferenceInNode(n);
      if(!r)continue;
      const id=byKey.get(r.workflowId+"@"+r.revision);
      if(!id)throw Error("缺少「"+n.label+"」的固定子流程，请作者重新导出工作流包。");
      n.config.workflowRef={workflowId:id,revision:1};
    }
    d.workflowId=e.workflowId=ids[i];
    d.revision=e.definitionRevision=e.editorRevision=1;
  }
}

/** Exports get package-local identities. A pinned, read-only submission
 * retains each exact revision but never the author's connection hints. */
export function portablePackage(source:unknown,identity:"component"|"pinned"="component"):WorkflowPackage{
  guard(source);
  const legacy=!!source && typeof source==="object" && !("format" in source) && "definition" in source && "editor" in source;
  const parsed=envelope.safeParse(legacy?{format,version:1,root:source,children:[]}:source);
  if(!parsed.success)throw Error("无法识别此工作流或文件版本不兼容，请重新导出。");
  const pack:WorkflowPackage=parsed.data;
  const docs=packageDocuments(pack);
  if(pack.version===2&&!pack.root.resourceHints)throw Error("缺少资源清单，请重新导出。");
  for(const doc of docs){
    validate(doc);
    if(identity==="pinned"){
      const {workflowId,revision}=doc.definition;
      if(revision<1 || !/^[A-Za-z0-9_.:-]{1,160}$/.test(workflowId) || workflowId in Object.prototype)
        throw Error("请先保存主流程及所有子流程的固定版本。");
      doc.resourceHints=[];
      delete doc.editor.resultPresentation;
    }else if(pack.version===1)delete doc.resourceHints;
    else hintsFor(doc);
  }
  const children=new Map(pack.children.map(doc=>[workflowDocumentIdentity(doc),doc]));
  if(children.has(workflowDocumentIdentity(pack.root)))throw Error("主流程与子流程重复。");
  const closure=fixedDrafts(pack.root,(id,rev)=>children.get(id+"@"+rev));
  if(closure.size!==pack.children.length)throw Error("存在重复或未使用的子流程。");
  const slots=new Map<string,string>();
  function slot(kind:string,ref:unknown){
    const key=JSON.stringify([kind,ref]);
    if(!slots.has(key))slots.set(key,marker+kind+":"+(slots.size+1));
    return slots.get(key)!;
  }
  for(const {definition:d} of docs)for(const node of d.nodes){
    const c=node.config;
    const ref=workflowReferenceInNode(node);
    if(ref){
      const target=children.get(ref.workflowId+"@"+ref.revision);
      const issue=referenceMappingIssues(target?.definition,node.inputs,node.writes,{inputSchema:d.inputSchema,stateSchema:d.state.schema})[0];
      if(issue)throw Error(node.label+" · "+issue.message);
    }
    if(node.type==="core.llm"){
      c.providerRef=slot("model",[c.providerRef,c.modelRef]);c.modelRef="";
    }
    if(node.type==="core.tool") {
      const hint=docs.find(doc=>doc.definition===d)?.resourceHints?.find(h=>h.node===node.id);
      c.toolRef=slot("tool",c.toolRef)+(hint?":"+hint.kind:"");
    }
    if(Array.isArray(c.allowedToolRefs))c.allowedToolRefs=c.allowedToolRefs.map((ref,index)=>{
      const hint=docs.find(doc=>doc.definition===d)?.resourceHints?.find(h=>h.node===node.id&&h.index===index);
      return slot("tool",ref)+(hint?":"+hint.kind:"");
    });
  }
  if(identity==="component")remapDocuments(pack,docs.map((_,i)=>"component-"+i));
  return pack;
}
export function readPackage(text:string){
  if(new TextEncoder().encode(text).length>maxPackageBytes)throw Error("请选择不超过 8 MB 的工作流文件。");
  let value:unknown;
  try{value=JSON.parse(text)}catch{throw Error("文件不是有效的 JSON，请重新选择。")}
  return portablePackage(value);
}
export function pendingNode(n:WorkflowNodeV2){
  return [n.config.providerRef,n.config.toolRef,...Array.isArray(n.config.allowedToolRefs)?n.config.allowedToolRefs:[]].some(ref=>typeof ref==="string" && ref.startsWith(marker));
}
export function packageNeeds(pack:WorkflowPackage){
  const groups=new Map<string,PackNeed>();
  function add(key:unknown,kind:PackNeed["kind"],use:Usage){
    if(typeof key!=="string" || !key.startsWith(marker))return;
    const group=groups.get(key)??{key,kind,uses:[] as Usage[]};
    group.uses.push(use);groups.set(key,group);
  }
  for(const {definition:d,resourceHints} of packageDocuments(pack))for(const node of d.nodes){
    const use={node,parent:d.name};
    if(node.type==="core.llm")add(node.config.providerRef,"model",use);
    if(node.type==="core.tool")add(node.config.toolRef,"tool",{...use,hint:resourceHints?.find(h=>h.node===node.id&&h.index===undefined)});
    if(Array.isArray(node.config.allowedToolRefs))node.config.allowedToolRefs.forEach((ref,index)=>add(ref,"tool",{...use,index,hint:resourceHints?.find(h=>h.node===node.id&&h.index===index)}));
  }
  return [...groups.values()];
}
export function packOptions(need:PackNeed, env:WorkflowEnvironment|undefined,tools:WorkflowTool[]):PackChoice[]{
  if(need.kind==="model")return (env?.providers??[]).flatMap(p=>p.modelRefs.map(model=>({ref:p.ref,model,label:p.name+" · "+model})));
  return tools.filter(t=>t.available!==false && need.uses.every(({node,index,hint})=>(hint?matchesHint(hint,t):index!==undefined||!node.config.contractDigest||node.config.contractDigest===t.contractDigest) && (index!==undefined ||
      templateToolCompatible({kind:"tool",field:"toolRef",graphPath:[],nodeId:node.id,label:node.label,inputNames:Object.keys(node.inputs)},t))))
    .map(t=>({ref:t.ref,label:(t.group&&t.group!==t.name?t.group+" · ":"")+t.name+(t.declaredReadOnly&&!t.declaredDestructive?" · 只读":" · 可能写入"),digest:t.contractDigest}));
}
export function bindPackage(pack:WorkflowPackage,choices:Record<string,PackChoice>,env:WorkflowEnvironment|undefined,tools:WorkflowTool[]){
  const copy=structuredClone(pack);
  for(const need of packageNeeds(copy)){
    const choice=choices[need.key];
    if(!choice)continue;
    const found=packOptions(need,env,tools).find(o=>o.ref===choice.ref && o.model===choice.model && o.digest===choice.digest);
    if(!found)throw Error("资源已发生变化，请重新选择。");
    for(const {node,index} of need.uses){
      const c=node.config;
      if(need.kind==="model"){c.providerRef=found.ref;c.modelRef=found.model!}
      else if(index!==undefined && Array.isArray(c.allowedToolRefs))c.allowedToolRefs[index]=found.ref;
      else {c.toolRef=found.ref;c.contractDigest=found.digest!}
    }
  }
  return copy;
}
