import type {JsonValue} from "../../workflow/domain/v2/types.js";
import {candidates,fieldKind,fieldSchema,matchingFieldSchema,type OutputReference} from "../learningPoints/outputContract.js";
import {compatibleInput,validateSelfInput} from "../learningPoints/outputSnapshot.js";
import type {PracticeTask} from "./model.js";
import {taskChoiceTitles} from "./labels.js";

export const inputExamples={
  missing:"未选择",available:"有候选，未选用",valid:"选用来源版本",provided:"自行提供",
  denied:"无权读取",expired:"版本过期",revoked:"已撤销",wrongType:"类型不符",
};
type Condition=keyof typeof inputExamples;
type Task=PracticeTask & {releaseId?:string;roundNumber?:number};
export type ExampleInput={
  state:Condition;origin?:string;version?:number;value?:string;confirmation?:string;
};
export type InputAssumptions=Record<string,Record<string,ExampleInput|Condition>>;
export type InputOrigin={key:string;taskId:string;title:string;kind:"workflow"|"text"|"json";self:boolean};

// These identifiers are local to the preview, never snapshot IDs or tokens.
// A different task, field, issue or course revision invalidates the choice.
export function previewSources(task:Task,link:OutputReference,tasks:readonly Task[],revision:string|number){
  const contract=fieldSchema(task,"input",link.input);
  const key=(source:Task,output:string)=>JSON.stringify([
    task.courseId,revision,task.id,task.releaseId,link.input,source.id,source.releaseId,output,
  ]);
  const options:InputOrigin[]=[];
  if(!task.courseId || !tasks.some(t=>t.id===task.id && t.courseId===task.courseId))return options;
  const titles=taskChoiceTitles(tasks);
  for(const candidate of candidates(link)){
    const source=tasks.find(t=>t.courseId===task.courseId && t.id===candidate.taskId);
    const port=source?.outputContract?.outputs.find(o=>o.id===candidate.outputId);
    if(!source || source.id===task.id || !port)continue;
    if(port.type==="workflow"){
      if(link.input!=="workflow" || task.mode==="instruction" || source.mode==="instruction")continue;
    } else if(fieldKind(contract)!==port.type ||
      !matchingFieldSchema(contract,fieldSchema(source,"output",port.field)))continue;
    options.push({key:key(source,port.id),taskId:source.id,title:(titles.get(source.id)??source.title)+(source.roundNumber?" · 第 "+source.roundNumber+" 轮":"")+" · "+port.name,kind:port.type,self:false});
  }
  const kind=fieldKind(contract);
  if(link.allowSelf && link.input!=="workflow" && kind)
    options.push({key:key(task,"@input/"+link.input),taskId:task.id,title:"自行提供",kind,self:true});
  return options;
}

// An explicit simulated authorization applies only to the exact selected
// source and sample. It can never grant the teacher access to a real output.
export const inputConfirmation=(choice:ExampleInput)=>JSON.stringify([
  choice.state,choice.origin,choice.version,choice.value,
]);

export function inspectExample(task:Task,link:OutputReference,options:InputOrigin[],sample?:ExampleInput|Condition) {
  const choice=typeof sample==="string"?{state:sample}:sample??{state:"missing"};
  if(choice.state!=="valid" && choice.state!=="provided")return inputExamples[choice.state]??"输入状态待核";
  const origin=options.find(item=>item.key===choice.origin && item.self===(choice.state==="provided"));
  if(!origin)return "来源或字段不可用";
  if(typeof choice.version!=="number" || !Number.isSafeInteger(choice.version) || choice.version<1)return "请指定有效版本";
  if(choice.confirmation!==inputConfirmation(choice))return "请确认所选版本和值的模拟使用权限";
  try {
    const value:JsonValue=origin.kind==="workflow"?null:
      origin.kind==="json"?JSON.parse(choice.value??""):choice.value??"";
    const body={type:origin.kind,value};
    if(origin.self)validateSelfInput(task,link.input,body);
    else if(!compatibleInput(task,link.input,body))return inputExamples.wrongType;
  } catch {return "示例值不符合字段要求";}
  return undefined;
}
