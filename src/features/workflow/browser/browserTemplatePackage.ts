import {templateDocuments,templateResourceOptions} from "../domain/v2/templateResources";
import {templateToolCompatible} from "../domain/v2/connectionReferences";
import {remapDocuments,portablePackage,type WorkflowPackage} from "../domain/v2/workflowPackage";
import type {WorkflowEnvironment,WorkflowTemplateBinding,WorkflowTemplateDetail,WorkflowTool} from "../domain/v2/types";

/** Materialize only the already authorized template response. Component
 * identities are the template's source ID + pinned revision, never a lookup
 * against a similarly named private workflow in the current account. */
export function browserTemplatePackage(detail:WorkflowTemplateDetail,workflowId:string,name:string,
  catalog:{items:WorkflowTool[];environment:WorkflowEnvironment},bindings:WorkflowTemplateBinding[]):WorkflowPackage {
  const manifest=detail.package;
  if(!manifest)throw Error("缺少模板依赖清单。");
  if(manifest.variables.some(variable=>!catalog.environment.availableVariableKeys?.includes(variable.key)))
    throw Error("模板需要的本机变量尚未配置，请先到资源中心检查。");
  const {root,children}=templateDocuments(detail);
  root.definition.name=name;
  const parts=new Map(children.map(doc=>[JSON.stringify([doc.definition.workflowId,doc.definition.revision]),doc]));
  if(parts.size!==children.length)throw Error("模板子流程的版本重复，请重新加载。");
  const pending=[...bindings];
  const tools=new Map<object,string[]>();
  for(const requirement of manifest.requirements){
    const {componentId,nodeId,field}=requirement;
    const part=componentId?parts.get(componentId):root;
    const node=part?.definition.nodes.find(item=>item.id===nodeId);
    const index=pending.findIndex(item=>item.componentId===componentId && item.nodeId===nodeId && item.field===field && !item.graphPath.length);
    const binding=index>=0?pending.splice(index,1)[0]:undefined;
    const option=templateResourceOptions(requirement,catalog.environment,catalog.items,[]).find(({binding:current})=>
      current.reference===(binding?.reference??requirement.reference) &&
      current.modelRef===(binding?.modelRef??requirement.modelRef) &&
      (!binding || current.contractDigest===binding.contractDigest));
    if(!node || !option)throw Error("「"+requirement.componentName+" · "+requirement.label+"」的执行资源不可用，请重新绑定。");
    const selected=option.binding;
    if(field==="providerRef"){
      node.config.providerRef=selected.reference;
      node.config.modelRef=selected.modelRef!;
    }else if(field==="toolRef"){
      const tool=catalog.items.find(t=>t.ref===selected.reference);
      if(!tool || !templateToolCompatible({kind:"tool",field,graphPath:[],nodeId,label:node.label,inputNames:Object.keys(node.inputs)},tool))
        throw Error("「"+node.label+"」的工具输入不匹配。");
      node.config.toolRef=tool.ref;
      node.config.contractDigest=tool.contractDigest;
    }else if(field==="allowedToolRefs"){
      const refs=tools.get(node)??[];
      if(refs.includes(selected.reference))throw Error("同一节点不能重复绑定相同工具。");
      refs.push(selected.reference);tools.set(node,refs);node.config.allowedToolRefs=refs;
    }else throw Error("当前浏览器不支持此模板的注册函数。");
  }
  if(pending.length)throw Error("模板绑定位置已改变，请重新选择。");
  const pack:WorkflowPackage={format:"eduflow.workflow",version:2,root,children};
  remapDocuments(pack,[workflowId,...children.map(()=>crypto.randomUUID())]);
  // Validate the complete graph without replacing the learner's chosen local bindings.
  portablePackage(pack,"pinned");
  return pack;
}
