import { z } from "zod";
import { stableJson } from "../classroom/assessment.js";
import type { PracticeTask } from "../classroom/model.js";
import type { JsonSchema, JsonValue } from "../../workflow/domain/v2/types.js";
import { operationGaps,taskOperations,type OutputBinding,type OutputPort } from "./dependencies.js";

const id = z.string().trim().min(1).max(180);
const field = id.refine(name => !["__proto__", "prototype", "constructor"].includes(name));
const portId=id.refine(value=>!value.startsWith("@input/"));
const shared = {id:portId, name:id};
const output = z.discriminatedUnion("type",[
  z.strictObject({...shared,type:z.literal("workflow")}),
  z.strictObject({...shared,type:z.literal("text"),field}),
  z.strictObject({...shared,type:z.literal("json"),field}),
]);
const reference = z.strictObject({
  taskId:id, outputId:portId, input:field, required:z.boolean(),
  alternatives:z.array(z.strictObject({taskId:id,outputId:portId})).max(31).optional(),
  allowSelf:z.boolean().optional(),
});
export const outputContractSchema = z.strictObject({
  outputs:z.array(output).max(32),
  references:z.array(reference).max(32),
});
export type OutputContract = z.infer<typeof outputContractSchema>;
export type OutputDeclaration = OutputContract["outputs"][number];
export type OutputReference = OutputContract["references"][number];
/** Formal definition delivery consumes a workflow fork, never the values
 * used for optional practice runs. Historical contracts retain all inputs. */
export function submissionReferences(links:readonly OutputReference[],mode:PracticeTask["submissionMode"]) {
  return mode==="definition" ? links.filter(link=>link.input==="workflow") : links;
}
export function candidates(link:OutputReference) {
  return [{taskId:link.taskId,outputId:link.outputId},...link.alternatives??[]];
}
export const selfPort=(input:string)=>"@input/"+input;
export function matchesSource(link:OutputReference,row:{task_id:string;output_id:string;delivery_id?:string},delivery?:string){
  if(row.output_id.startsWith("@input/"))return !!delivery && row.delivery_id===delivery &&
    !!link.allowSelf && link.input!=="workflow" && row.output_id===selfPort(link.input);
  return (!delivery || delivery!==row.delivery_id) &&
    candidates(link).some(c=>c.taskId===row.task_id && c.outputId===row.output_id);
}
type Task = Pick<PracticeTask,"id"> & Partial<Pick<PracticeTask,"inputSchema"|"outputSchema"|"mode"|"starter"|"outputContract">>;

function property(schema:JsonSchema|undefined, name:string) {
  const fields=schema?.properties;
  if (!fields || typeof fields!=="object" || Array.isArray(fields) || !Object.prototype.hasOwnProperty.call(fields,name)) return;
  const spec=fields[name];
  if (spec && typeof spec==="object" && !Array.isArray(spec)) return spec;
}

export function fieldSchema(task:Task, direction:"input"|"output", name:string) {
  if (task.mode==="instruction") return name==="answer" ? {type:"string"} : undefined;
  const key=direction==="input" ? "inputSchema" : "outputSchema";
  return property(task[key] ?? task.starter?.root.definition[key],name);
}

function shape(spec:Record<string,JsonValue>) {
  // Descriptive labels do not change the value contract. Other constraints
  // must agree before a field can be transferred between tasks.
  return stableJson(Object.fromEntries(Object.entries(spec).filter(([key]) =>
    !["description","title","examples","default"].includes(key))));
}
function kind(spec:JsonSchema|undefined) {
  if (spec?.type==="string") return "text";
  if (spec && ["object","array","number","integer","boolean"].includes(String(spec.type))) return "json";
}
export function compileOutputBindings(tasks:readonly Task[]) {
  const inputs:OutputPort[]=[], outputs:OutputPort[]=[], bindings:OutputBinding[]=[];
  const issues=new Set<string>();
  const contracts=new Map<string,OutputContract>();
  for (const task of tasks) {
    if (task.outputContract===undefined) continue;
    const contract=outputContractSchema.safeParse(task.outputContract);
    if (!contract.success) {issues.add("contract:"+task.id);continue;}
    contracts.set(task.id,contract.data);
    for (const item of contract.data.outputs) {
      const common={id:JSON.stringify([task.id,item.id]),operation:"run:"+task.id};
      if (item.type==="workflow") {
        if (task.mode==="instruction") issues.add("workflow:"+task.id);
        outputs.push({...common,field:"workflow",type:"workflow",schemaVersion:"2"});
        continue;
      }
      const spec=fieldSchema(task,"output",item.field);
      if (!spec || kind(spec)!==item.type) {issues.add("output:"+common.id);continue;}
      outputs.push({...common,field:"data:"+item.field,type:item.type,schemaVersion:shape(spec)});
    }
  }
  for (const task of tasks) {
    for (const link of contracts.get(task.id)?.references ?? []) {
      const source=contracts.get(link.taskId)?.outputs.find(o=>o.id===link.outputId);
      const input=JSON.stringify([task.id,link.input]);
      const spec=fieldSchema(task,"input",link.input);
      const workflow=source?.type==="workflow" && task.mode!=="instruction" && link.input==="workflow";
      const type=workflow ? "workflow" : kind(spec);
      if (!source || !type || source.type!==type || candidates(link).some(c=>c.taskId===task.id) || (link.allowSelf && link.input==="workflow")) {
        issues.add("input:"+input);
        continue;
      }
      inputs.push({id:input,operation:"run:"+task.id,field:link.input,type,schemaVersion:workflow?"2":shape(spec!)});
      bindings.push(referenceBinding(task.id,link));
    }
  }
  return {inputs,outputs,bindings,issues};
}

// Publication has both contracts. At execution the release has already frozen
// and type-checked them, and only the consuming task is exposed to the learner.
function referenceBinding(taskId:string,link:OutputReference):OutputBinding{
  return {input:JSON.stringify([taskId,link.input]),output:JSON.stringify([link.taskId,link.outputId]),required:link.required,
    alternatives:link.alternatives?.map(c=>JSON.stringify([c.taskId,c.outputId])),allowSelf:link.allowSelf};
}

export function inputOperation(links:readonly OutputReference[],selected:Record<string,unknown>){
  const task="consumer";
  const operation=taskOperations(task,"point",true)[0];
  const bindings=links.map(link=>referenceBinding(task,link));
  const available=new Set<string>();
  const inputs=bindings.map(({input:id},i)=>{
    const field=links[i].input;
    if(Object.prototype.hasOwnProperty.call(selected,field) && selected[field])available.add(id);
    return {id,field,operation:operation.id};
  });
  const gaps=operationGaps({operations:[operation],inputs,bindings,prerequisites:[]},
    operation.id,new Set(),available);
  const missing=links.filter((_,i)=>gaps.missing.includes(bindings[i]));
  const unexpected=Object.keys(selected).filter(key=>!links.some(link=>link.input===key));
  return {missing,unexpected,allowed:gaps.allowed&&!unexpected.length};
}

export function inputStatus(links:readonly OutputReference[],available?:ReadonlySet<string>){
  return links.map(({input,required})=>({input,required,available:available?.has(input)??null}));
}

export function inputOrigin(source:{output_id?:string;task_id?:string}) {
  return source.output_id?.startsWith("@input/") ? "自行提供"
    : [source.task_id,source.output_id].filter(Boolean).join(" · ") || "引用成果";
}
