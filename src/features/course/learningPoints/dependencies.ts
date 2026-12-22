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
export function operationGaps(plan:ReleasePlan, target:string, satisfied:ReadonlySet<string>,
  availableInputs:ReadonlySet<string>) {
  const operation=plan.operations.find(o=>o.id===target);
  if(!operation) throw new Error("Unknown operation");
  const prerequisites=plan.prerequisites.filter(p=>p.hard && p.target===target && !satisfied.has(p.source)).map(p=>p.source);
  const inputs=new Set(plan.inputs.filter(port=>port.operation===target).map(port=>port.id));
  const missing=plan.bindings.filter(link=>link.required && inputs.has(link.input) && !availableInputs.has(link.input));
  const waiting=operation.after.filter(id=>!satisfied.has(id));
  return {prerequisites,missing,waiting,allowed:!prerequisites.length && !missing.length && !waiting.length};
}
