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
export function compatiblePorts(input:OutputPort,output:OutputPort) {
  return input.type===output.type && input.schemaVersion===output.schemaVersion;
}
export type OutputBinding = {
  output:string;
  input:string;
  required:boolean;
  alternatives?:readonly string[];
  allowSelf?:boolean;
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
  // A required input needs one reachable producer. Different inputs are
  // independent requirements. Validate every advertised port, even optional ones.
  const choices=new Map<string,Set<string>[]>();
  for(const link of plan.bindings) {
    const input=inputs.get(link.input);
    const ids=[link.output,...link.alternatives??[]];
    if(!input || bound.has(link.input) || new Set(ids).size!==ids.length) {
      issues.add("binding:"+link.input);
      continue;
    }
    bound.add(link.input);
    const consumer=ops.get(input.operation);
    if(!consumer)continue;
    if(input.type==="workflow" && link.allowSelf)issues.add("workflow:"+link.input);
    const producers=new Set<string>();
    for(const id of ids) {
      const output=outputs.get(id);
      if(!output){issues.add("binding:"+link.input); continue;}
      if(!compatiblePorts(input,output))issues.add("type:"+link.input);
      const producer=ops.get(output.operation);
      if(producer && (!consumer.required || producer.required))producers.add(producer.id);
    }
    if(!link.required || (link.allowSelf && input.type!=="workflow"))continue;
    if(!producers.size)issues.add("optional:"+link.output);
    const group=choices.get(consumer.id)??[];
    group.push(producers);
    choices.set(consumer.id,group);
  }
  // Treat each group as one dependency. The first available member releases
  // that dependency exactly once, even when multiple alternatives are reachable.
  const remaining=new Map<string,number>();
  const outgoing=new Map<string,Set<()=>void>>();
  const ready:string[]=[];
  for(const [id,parents] of needs) {
    const groups=choices.get(id)??[];
    remaining.set(id,parents.size+groups.length);
    if(!remaining.get(id))ready.push(id);
    const waitFor=(sources:Iterable<string>)=>{
      let done=false;
      const release=()=>{
        if(done)return;
        done=true;
        const count=remaining.get(id)!-1;
        remaining.set(id,count);
        if(!count)ready.push(id);
      };
      for(const source of sources){
        const children=outgoing.get(source)??new Set();
        children.add(release);
        outgoing.set(source,children);
      }
    };
    for(const source of parents)waitFor([source]);
    for(const group of groups)waitFor(group);
  }
  for(const id of ready)for(const notify of outgoing.get(id)??[])notify();
  for(const [id,count] of remaining)if(count>0)issues.add("unreachable:"+id);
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
  id: string; title?: string; reason?:string; outputContract?: {outputs: readonly {id: string}[]};
  knowledge?:readonly {id:string;title:string}[];
}[]) {
  const blocked=issues.find(issue=>issue.startsWith("task:"));
  if(blocked){
    const id=blocked.slice(5);
    const task=tasks.find(t=>t.id===id);
    return "请修正已安排的任务“"+(task?.title?.trim()||id)+"”。"+(task?.reason??"请检查任务设置。");
  }
  if(issues.some(issue=>issue.startsWith("learning:"))){
    const gaps=new Set(issues);
    const missing=tasks.flatMap(task=>{
      const points=task.knowledge?.filter(point=>gaps.has("learning:"+JSON.stringify([task.id,point.id])));
      return points?.length?["任务「"+task.title+"」关联的"+points.map(p=>"「"+p.title+"」").join("、")]:[];
    });
    return (missing.join("，")||"关联学习点")+"缺少新学员可完成的学习入口。请补充必学小练习、核对可用的外部学习入口，或在任务设置中明确改为独立实践。";
  }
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
