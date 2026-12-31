/** UI names only. Historical receipts and stored course text stay untouched. */
export const pointLabel="学习点";
export const practiceLabel="实践任务";

/** Adjacent chapter, lesson and point titles often coincide in authored courses. */
export function coursePositionLabel(...parts: (string | undefined)[]) {
  const titles = parts.filter((title): title is string => !!title);
  return titles.filter((title, i) => title !== titles[i - 1]).join(" · ");
}

export function taskSummary(description:string) {
  return description.trim().replace(/\s+/g," ").slice(0,56);
}

/** Derive ordinals from the full authorized list, before filtering the selection.
 * Multiple rounds of one task count as one name in a task picker. */
export function namesakeLabels<T>(rows:readonly T[], id:(row:T)=>string, key:(row:T)=>string) {
  const groups=new Map<string,T[]>();
  for(const row of rows){
    const name=key(row);
    const matches=groups.get(name)??[];
    matches.push(row);
    groups.set(name,matches);
  }
  const labels=new Map<T,string>();
  for(const matches of groups.values()){
    if(matches.length<2)continue;
    const ids=[...new Set(matches.map(id))].sort();
    if(ids.length<2)continue;
    const tags=new Map(ids.map((value,i)=>[value,"同名任务 "+(i+1)]));
    for(const row of matches)labels.set(row,tags.get(id(row))!);
  }
  return labels;
}

export function taskQualifier(tag?:string, summary?:string, mode?:unknown) {
  const kind=mode==="instruction"?"文字或链接":mode==="workflow"?"工作流":"";
  return tag ? [tag,kind,summary].filter(Boolean).join(" · ") : "";
}

export function taskChoiceLabel(title:string, tag:string|undefined, task:{description?:unknown;mode?:unknown;workflowTemplateId?:unknown}) {
  if(!tag)return title;
  const summary=typeof task.description==="string" ? taskSummary(task.description) : "";
  const mode=task.mode ?? (task.workflowTemplateId ? "workflow" : undefined);
  return title+" · "+taskQualifier(tag,summary,mode);
}

/** Group only within the same issued scope, even when the inbox has many courses. */
export function deliveryNames<T extends Pick<import("./model").StudentDelivery,
  "classId"|"courseId"|"revision"|"roundNumber"|"taskId"|"title">>(rows:readonly T[]) {
  return namesakeLabels(rows,d=>d.taskId,d=>JSON.stringify([d.classId,d.courseId,d.revision,d.roundNumber??1,d.title]));
}

export function taskChoiceTitles(tasks:readonly {id:string;title:string;description?:string;mode?:string;workflowTemplateId?:string}[]) {
  const tags=namesakeLabels(tasks,t=>t.id,t=>t.title);
  return new Map([...tags].map(([t,tag])=>[t.id,taskChoiceLabel(t.title,tag,t)]));
}

/** A class issue keeps its source draft. Publishing to the platform consumes
 * the draft and has a separate, opaque course revision. */
export function publicationLabel(platformPublished:boolean, classEdition:number|undefined, draftRevision:number) {
  const parts:string[]=[];
  if(platformPublished) parts.push("平台已发布");
  if(classEdition) parts.push("班级已发 v"+classEdition);
  if(draftRevision && draftRevision!==classEdition)
    parts.push((parts.length?"另有草稿 v":"课程草稿 v")+draftRevision);
  return parts.join(" · ") || "课程草稿";
}

export function definitionContext(settings:unknown) {
  if(settings && typeof settings==="object" && "submissionMode" in settings && settings.submissionMode==="proofs")
    return {submissionMode:"proofs",submissionRequirement:"请由学生在实践页核对运行证明和版本摘要。不提交工作流定义或运行结果。"};
  if(settings && typeof settings==="object" && "submissionMode" in settings && settings.submissionMode==="results")
    return {submissionMode:"results",submissionRequirement:"请由学生在实践页按案例选择指定结果字段并确认。额外运行只交证明。"};
  return settings && typeof settings==="object" && "submissionMode" in settings && settings.submissionMode==="definition"
    ? {submissionMode:"definition",submissionRequirement:"仅交已保存的定义和固定版本子流程。开始后无需运行，由学生在实践页核对提交。"}
    : {};
}

export function classroomSubmissionLabel(task:import("./model").PracticeSettings) {
  const names=task.cases.map(c=>c.name).filter(Boolean).join("、");
  const specified=names?"指定案例（"+names+"）":"指定案例";
  if(task.submissionMode==="proofs")
    return `仅交本机运行证明和版本摘要，不提交定义、输入、结果或日志。每个${specified}至少一次，同一版本共需至少 ${Math.max(task.minimumRuns,task.cases.length)} 次。`;
  if(task.submissionMode==="results"){
    const cases=task.cases.flatMap(sample=>{
      const fields=task.resultFields?.filter(f=>f.caseId===sample.id)??[];
      return fields.length?[sample.name+" · "+fields.map(f=>f.field+"（"+f.type+"，"+(f.required?"必交":"选交")+"）").join("、")]:[];
    });
    return [task.includeDefinition?"提交工作流定义、固定子流程和选定结果":"仅提交选定结果和版本摘要，不交工作流定义",
      ...cases,task.minimumRuns?"每个"+specified+"至少运行一次，共至少 "+Math.max(task.cases.length,task.minimumRuns)+" 次，额外运行只交证明":"每个结果案例选一次运行"].join("。")+"。";
  }
  if(task.submissionMode==="definition")
    return "仅提交已保存的工作流定义和固定版本子流程，无需运行。个人连接、运行输入、结果和日志留在本机。";
  return task.submissionMode==="runs"
    ? `提交已保存的工作流和运行证明。每个${specified}至少运行一次，同一版本共需至少 ${Math.max(task.minimumRuns,task.cases.length)} 次。运行结果留在本机。`
    : "仅提交已保存的工作流，练习可选";
}
