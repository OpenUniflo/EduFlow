import { ArrowRight, FileText } from "lucide-react";
import { GRAPH_OUTPUT_NODE_ID, pointerFieldName, stateFieldConsumers, stateFieldProducers } from "../../domain/v2/dataFlow";
import { obj } from "../../domain/v2/files";
import type { WorkflowDefinitionV2, WorkflowNodeV2, WorkflowEnvironment, WorkflowTool } from "../../domain/v2/types";
import type { NodePanelSection } from "./NodePanel";

const titles:Record<string,Record<string,string>>={
  "core.start":{inputs:"运行时需要提供什么",outlets:"从哪一步开始"},
  "core.end":{outputs:"返回哪些内容","run-result":"结果如何展示"},
  "core.llm":{resource:"使用哪个模型",inputs:"给模型的内容",processing:"给模型的指令"},
  "core.tool":{resource:"连接与操作",inputs:"发送哪些参数",outputs:"使用返回结果"},
  "core.tool_dispatch":{inputs:"模型建议的调用",processing:"允许执行的工具",outputs:"工具返回的消息"},
  "core.router":{inputs:"用什么判断",processing:"判断条件",outlets:"满足条件后去哪"},
  "core.transform":{resource:"转换方式",inputs:"待处理的数据",outputs:"转换结果"},
  "core.confirm":{inputs:"向用户展示什么",processing:"需要填写的内容",outputs:"保存用户回应",outlets:"提交后继续"},
  "core.function":{resource:"函数来源",inputs:"传入参数",processing:"函数代码",outputs:"返回值"},
  "core.subgraph":{reference:"调用哪个版本",inputs:"传给子流程",outputs:"接收子流程结果"},
  "core.memory":{inputs:"读写内容",processing:"记忆操作与范围",outputs:"读取结果"},
  "core.progress":{inputs:"进度信息来源",processing:"阶段与进度",outputs:"后续可用的进度"},
  "control.fork":{outlets:"同时启动哪些分支"},
  "control.join":{inputs:"等待哪些分支",processing:"汇合规则",outlets:"汇合后继续"},
  "control.send":{inputs:"要分发的列表",processing:"逐项处理方式",outlets:"分发目标与后续步骤"},
};
const defaults:Record<string,string>={inputs:"读取内容",outputs:"交给下一步",outlets:"下一步",advanced:"高级设置"};
export function sectionNames(type:string,sections:NodePanelSection[]){
  return sections.map(s=>({...s,title:titles[type]?.[s.id]??defaults[s.id]??s.title,
    description: ["inputs","processing","outputs"].includes(s.id)?undefined:s.description}));
}
const readable:Record<string,string>={text:"正文",pages:"分页",rows:"表格行",warnings:"提示",files:"原件",results:"逐份结果",data:"结构化数据",value:"结果",messages:"消息",toolCalls:"工具调用"};
function outputName(node:WorkflowNodeV2,key:string){
  const output=pointerFieldName(node.writes[key])??key;
  return node.type==="core.llm"&&output==="text"?"模型回复":readable[output]??key;
}

// Only label a direct, unambiguous data dependency. Execution order alone is insufficient.
export function edgeHints(graph:WorkflowDefinitionV2){
  const consumers=stateFieldConsumers(graph),producers=stateFieldProducers(graph);
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  const hints=new Map<string,string>();
  for(const edge of graph.transitions){
    const source=nodes.get(edge.from),target=nodes.get(edge.to);
    if(!source||!target||edge.outlet!=="next")continue;
    const labels:string[]=[];
    if(source.type==="core.start"){
      for(const input of Object.values(target.inputs)){
        if(input.source!=="input")continue;
        const field=pointerFieldName(input.pointer);
        if(field)labels.push(String(obj(obj(graph.inputSchema.properties)[field]).title||field));
      }
    }else for(const key of Object.keys(source.writes)){
      if(producers.get(key)?.length===1 && consumers.get(key)?.includes(target.type==="core.end"?GRAPH_OUTPUT_NODE_ID:target.id))
        labels.push(target.type==="core.end"?
          String(obj(obj(graph.outputSchema.properties)[Object.keys(graph.outputBindings).find(k=>{
            const v=graph.outputBindings[k];return v.source==="state"&&pointerFieldName(v.pointer)===key;
          })??""]).title||outputName(source,key)):outputName(source,key));
    }
    if(labels.length===1&&labels[0].length<=7)hints.set(edge.id,labels[0]);
  }
  return hints;
}

export function OutputDestinations({node,consumers,labels,focus}:{node:WorkflowNodeV2;consumers:Map<string,string[]>;labels:Record<string,string>;focus:(id:string)=>void}){
  return <div className="wf-destinations">{Object.keys(node.writes).map(key=>{
    const targets=consumers.get(key)??[];
    return <div key={key}><span title={key}><FileText size={14}/>{outputName(node,key)}</span><ArrowRight size={14}/>
      <div>{targets.length?targets.map(id=><button type="button" key={id} onClick={()=>focus(id)}>{id===GRAPH_OUTPUT_NODE_ID?"最终结果":labels[id]??id}</button>):<small>尚未使用</small>}</div>
    </div>})}</div>
}

// Keep the confirmation specific even when a referenced child sends data.
export function outgoingNotice(graphs:WorkflowDefinitionV2[], env:WorkflowEnvironment|undefined, tools:WorkflowTool[]){
  const lines=new Set<string>();
  for(const graph of graphs){
    const producers=stateFieldProducers(graph);
    for(const n of graph.nodes){
      const input=[...new Set(Object.entries(n.inputs).map(([key,b])=>{
        if(b.source==="input"){
          const name=pointerFieldName(b.pointer);
          if(name)return String(obj(obj(graph.inputSchema.properties)[name]).title||name);
        }
        if(b.source==="state"){
          const name=pointerFieldName(b.pointer);
          const ids=name?producers.get(name):undefined;
          const from=ids?.length===1?graph.nodes.find(x=>x.id===ids[0]):undefined;
          if(from&&name)return from.label+"的"+outputName(from,name);
        }
        return key;
      }))].join("、");
      if(n.type==="core.llm"){
        const provider=env?.providers.find(p=>p.ref===n.config.providerRef);
        const target=provider?provider.name+" · "+String(n.config.modelRef):"所选模型";
        lines.add(n.label+" → "+target+"，将发送提示词"+(input?"和"+input:"")+(n.inputs.attachments?"（含原件）":"")+"。");
      }
      const refs=n.type==="core.tool"?[n.config.toolRef]:Array.isArray(n.config.allowedToolRefs)?n.config.allowedToolRefs:[];
      for(const ref of refs){
        const tool=tools.find(t=>t.ref===ref);
        lines.add(n.label+" → "+(tool?.name??"所选工具")+"，可能发送"+(n.type==="core.tool"&&input?input:"调用参数")+(tool?.declaredReadOnly?"（声明只读）":"并写入外部数据")+"。");
      }
    }
  }
  return [...lines].join("\n");
}
