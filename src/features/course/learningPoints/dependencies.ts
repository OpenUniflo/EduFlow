/** Operation IDs are scoped to a single resolved release. Never grant a learner
 * access to a source merely because a dependency mentions its operation ID. */
export type Operation = {
  id: string;
  pointId: string;
  kind: "start" | "learn" | "run" | "produce" | "submit" | "pass" | "complete" | "master";
  required: boolean;
  after: readonly string[];
};
export type Prerequisite = { source:string; target:string; hard:boolean };
export type OutputPort = {
  id:string;
  operation:string;
  field:string;
  type:"workflow" | "text" | "json";
  schemaVersion:string;
};
export type OutputBinding = {
  output:string;
  input:string;
  required:boolean;
  // Resolved from the target input policy, never from a learner assertion.
  authorizedAlternative?:boolean;
};
export type ReleasePlan = {
  operations:readonly Operation[];
  prerequisites:readonly Prerequisite[];
  outputs:readonly OutputPort[];
  inputs:readonly OutputPort[];
  bindings:readonly OutputBinding[];
};

// Output bindings are produced and consumed at run time. A hard task
// prerequisite waits for approval, so its edge starts at pass, not run.
export function taskOperations(id:string,pointId:string,required:boolean,after:readonly string[]=[]):Operation[] {
  const run="run:"+id, submit="submit:"+id;
  return [
    {id:run,pointId,kind:"run",required,after},
    {id:submit,pointId,kind:"submit",required:true,after:[run]},
    {id:"pass:"+id,pointId,kind:"pass",required:true,after:[submit]},
  ];
}

export function taskPrerequisite(source:string,target:string,hard=true):Prerequisite {
  return {source:"pass:"+source,target:"run:"+target,hard};
}

export function validateReleasePlan(plan:ReleasePlan) {
  const issues = new Set<string>();
  function index<T extends {id:string}>(rows:readonly T[]) {
    const result=new Map<string,T>();
    for(const item of rows) {
      if(!item.id.trim() || result.has(item.id)) issues.add("duplicate:"+item.id);
      result.set(item.id,item);
    }
    return result;
  }
  const ops=index(plan.operations);
  const outputs=index(plan.outputs), inputs=index(plan.inputs);
  const needs=new Map<string,Set<string>>();
  for(const op of ops.values()) {
    needs.set(op.id,new Set(op.after));
    for(const source of op.after) if(!ops.has(source)) issues.add("unknown:"+source);
  }
  for(const p of plan.prerequisites) {
    const source=ops.get(p.source);
    if(!source || !ops.has(p.target) || !["complete","master","pass"].includes(source.kind)) {
      issues.add("prerequisite:"+p.source);
      continue;
    }
    if(!p.hard) continue;
    if(!source.required && source.kind==="complete") issues.add("optional:"+p.source);
    needs.get(p.target)!.add(p.source);
  }
  for(const ports of [outputs,inputs]) {
    const fields=new Set<string>();
    for(const port of ports.values()) {
      const key=JSON.stringify([port.operation,port.field]);
      if(!ops.has(port.operation) || !port.field.trim() || !port.schemaVersion.trim() || fields.has(key))
        issues.add("port:"+port.id);
      fields.add(key);
    }
  }
  const bound=new Set<string>();
  for(const link of plan.bindings) {
    const output=outputs.get(link.output), input=inputs.get(link.input);
    if(!input || !output || bound.has(link.input)) {
      issues.add("binding:"+link.input);
      continue;
    }
    bound.add(link.input);
    if(input.type!==output.type || input.schemaVersion!==output.schemaVersion) issues.add("type:"+link.input);
    if(!link.required || link.authorizedAlternative) continue;
    const producer=ops.get(output.operation);
    const consumer=ops.get(input.operation);
    if(!producer || !consumer) continue;
    if(!producer.required && consumer.required) issues.add("optional:"+output.id);
    needs.get(consumer.id)!.add(producer.id);
  }
  // Only hard operation constraints participate. A point-level cycle may be
  // executable when it produces an intermediate result before submission.
  const outgoing=new Map<string,string[]>();
  const ready:string[]=[];
  for(const [id,parents] of needs) {
    if(!parents.size) ready.push(id);
    for(const parent of parents){
      const children=outgoing.get(parent)??[];
      children.push(id);
      outgoing.set(parent,children);
    }
  }
  for(const parent of ready) for(const child of outgoing.get(parent)??[]) {
    const waiting=needs.get(child)!;
    waiting.delete(parent);
    if(!waiting.size) ready.push(child);
  }
  for(const [id,parents] of needs) if(parents.size) issues.add("unreachable:"+id);
  return [...issues];
}

/** Facts are filtered by the caller to the actor, release and current round.
 * Missing input blocks the operation consuming it, never opening the point. */
export function operationGaps(plan:Pick<ReleasePlan,"operations"|"bindings"|"prerequisites"> & {
  inputs:readonly Pick<OutputPort,"operation"|"id">[];outputs?:ReleasePlan["outputs"];
}, target:string, satisfied:ReadonlySet<string>,
  availableInputs:ReadonlySet<string>) {
  const operation=plan.operations.find(o=>o.id===target);
  if(!operation) throw new Error("Unknown operation");
  const prerequisites=plan.prerequisites.filter(p=>p.hard && p.target===target && !satisfied.has(p.source)).map(p=>p.source);
  const inputs=new Set(plan.inputs.filter(port=>port.operation===target).map(port=>port.id));
  const missing=plan.bindings.filter(link=>link.required && inputs.has(link.input) && !availableInputs.has(link.input));
  const waiting=operation.after.filter(id=>!satisfied.has(id));
  return {prerequisites,missing,waiting,allowed:!prerequisites.length && !missing.length && !waiting.length};
}

/** Both publishing endpoints use the same advice. Only name tasks in the author's draft. */
export function releaseIssueMessage(issues: readonly string[], tasks: readonly {
  id: string; title?: string; outputContract?: {outputs: readonly {id: string}[]};
}[]) {
  const optional = issues.find(issue => issue.startsWith("optional:["));
  if (optional) {
    const source = tasks.find(task => task.outputContract?.outputs?.some(output =>
      optional === "optional:" + JSON.stringify([task.id, output.id])));
    const name = source?.title?.trim();
    return `必做任务不能强制引用选做任务${name ? "“" + name + "”" : ""}的成果。请取消“必须引用此成果”，允许学生自行输入，或将来源任务设为必做。`;
  }
  if (issues.some(issue => issue.startsWith("material:")))
    return "材料或分段已失效，请重新选择关联内容。";
  if (issues.some(issue=>issue.startsWith("prerequisite:master:")))
    return "前置学习点缺少可认定掌握的学习和评价要求，请核对后再发布。";
  if (issues.some(issue => issue.startsWith("optional:complete:")))
    return "前置学习点没有必学内容。请补充必学要求，或取消强制前置关系。";
  if (issues.some(issue => /^(input|output|type|port|binding|workflow|contract):/.test(issue)))
    return "请检查来源任务是否仍有该输出、输出与输入字段的类型是否一致，以及同一输入是否重复绑定。";
  if (issues.some(issue => /^(unknown|prerequisite|unplaced):/.test(issue)))
    return "请检查前置任务和学习点是否仍在课程中，并为每项任务安排学习点。";
  if (issues.some(issue => issue.startsWith("unreachable:")))
    return "任务无法按当前顺序完成。请检查前置任务和必需的输出引用是否互相等待。";
  return undefined;
}
