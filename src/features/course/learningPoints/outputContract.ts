import { z } from "zod";
import { stableJson } from "../classroom/assessment.js";
import type { PracticeTask } from "../classroom/model.js";
import type { JsonSchema, JsonValue } from "../../workflow/domain/v2/types.js";
import type { OutputBinding, OutputPort } from "./dependencies.js";

const id = z.string().trim().min(1).max(180);
const field = id.refine(name => !["__proto__", "prototype", "constructor"].includes(name));
const shared = {id, name:id};
const output = z.discriminatedUnion("type",[
  z.strictObject({...shared,type:z.literal("workflow")}),
  z.strictObject({...shared,type:z.literal("text"),field}),
  z.strictObject({...shared,type:z.literal("json"),field}),
]);
const reference = z.strictObject({
  taskId:id, outputId:id, input:field, required:z.boolean(),
});
export const outputContractSchema = z.strictObject({
  outputs:z.array(output).max(32),
  references:z.array(reference).max(32),
});
export type OutputContract = z.infer<typeof outputContractSchema>;
export type OutputDeclaration = OutputContract["outputs"][number];
export type OutputReference = OutputContract["references"][number];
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
      if (!source || !type || source.type!==type || task.id===link.taskId) {
        issues.add("input:"+input);
        continue;
      }
      inputs.push({id:input,operation:"run:"+task.id,field:link.input,type,schemaVersion:workflow?"2":shape(spec!)});
      bindings.push({input,output:JSON.stringify([link.taskId,link.outputId]),required:link.required});
    }
  }
  return {inputs,outputs,bindings,issues};
}
