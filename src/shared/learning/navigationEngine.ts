import {courseFrontier,courseStatus,waitLabel} from "./courseFrontier.js";
import { satisfiesTeachingPrerequisite } from "./teachingPrerequisites.js";
import { NAVIGATION_POLICY_VERSION, type NavigationAsset, type NavigationEngineInput, type NavigationNode, type NavigationPathItem, type NavigationPlan } from "./navigation.js";
export { NAVIGATION_POLICY_VERSION } from "./navigation.js";

const byRoute = (left: NavigationNode, right: NavigationNode) => left.lessonOrder - right.lessonOrder || left.coverageOrder - right.coverageOrder || left.id.localeCompare(right.id);
const assetsForNode=(assets:NavigationAsset[],nodeId:string)=>{const matching=assets.filter((asset)=>asset.nodeId===nodeId);const required=matching.filter((asset)=>asset.required);return required.length?required:matching;};

/** Scope only after applying the full route's teaching and activity gates. */
export function navigationFrontier(input:NavigationEngineInput,path:readonly NavigationPathItem[]) {
  return courseFrontier(path.map(item=>({id:item.nodeId,item,
    optional:input.coursePoints?.[item.nodeId]?.optional,
    inProgress:input.coursePoints?.[item.nodeId]?.inProgress ?? item.state==="underway",
    complete:item.state==="learned" || item.state==="skipped",
    wait:item.state==="blocked"?input.coursePoints?.[item.nodeId]?.wait??"prerequisite" as const:undefined})));
}

/** Instructional policy: curriculum ranks candidates; Course-local teaching prerequisites gate eligibility. */
export function computeNavigationPlan(input: NavigationEngineInput): NavigationPlan {
  const rank = new Map(input.personalRoute?.orderedNodeIds.map((id, index) => [id, index]));
  const ordered = [...input.nodes].sort(input.personalRoute
    ? (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || byRoute(a, b)
    : byRoute);
  const titleById = new Map(ordered.map((node) => [node.id, node.title]));
  const prerequisiteIds = new Map<string, string[]>();
  const courseNodeIds=new Set(ordered.map((node)=>node.id));
  input.prerequisiteEdges.filter((edge)=>edge.strength !== "soft" && courseNodeIds.has(edge.source)&&courseNodeIds.has(edge.target)).forEach((edge) => prerequisiteIds.set(edge.target, [...(prerequisiteIds.get(edge.target) ?? []), edge.source].sort()));
  const outgoing=new Set(input.prerequisiteEdges.filter((edge)=>courseNodeIds.has(edge.source)&&courseNodeIds.has(edge.target)).map((edge)=>edge.source));
  const targets=(input.targetNodeIds.length?input.targetNodeIds:ordered.filter((node)=>!outgoing.has(node.id)).map((node)=>node.id)).filter((id)=>courseNodeIds.has(id));
  const relevant=new Set<string>(); const visit=(id:string)=>{if(relevant.has(id)||!courseNodeIds.has(id))return;relevant.add(id);(prerequisiteIds.get(id)??[]).forEach(visit);};targets.forEach(visit);
  const path = ordered.filter((node)=>input.personalRoute || relevant.has(node.id)).map((node): NavigationPathItem => {
    const scoped = input.coursePoints?.[node.id];
    if (scoped) {
      if(scoped.optional)return {nodeId:node.id,title:node.title,state:"skipped",blockedBy:[]};
      if (scoped.blockedBy.length) {
        const sources = scoped.blockedBy;
        return {nodeId:node.id,title:node.title,state:"blocked",blockedBy:sources.map(id=>titleById.get(id)??id)};
      }
      if(scoped.wait && !scoped.completed)
        return {nodeId:node.id,title:node.title,state:"blocked",blockedBy:[waitLabel[scoped.wait]]};
      if (scoped.completed) {
        return {nodeId:node.id,title:node.title,state:input.knowledgeStatuses[node.id]==="mastered" ? "skipped":"learned",blockedBy:[]};
      }
      return {nodeId:node.id,title:node.title,state:(scoped.inProgress ?? (input.knowledgeStatuses[node.id] && input.knowledgeStatuses[node.id]!=="explore")) ? "underway":"eligible",blockedBy:[]};
    }
    const incompleteMicro = assetsForNode(input.microPaths, node.id).some((asset) => asset.required && !input.completedMicroPathIds.includes(asset.id));
    if (input.knowledgeStatuses[node.id] === "mastered" && !(input.enforceRequiredMicro && incompleteMicro)) return { nodeId: node.id, title: node.title, state: "skipped", blockedBy: [] };
    if (satisfiesTeachingPrerequisite(input.knowledgeStatuses[node.id]) && !incompleteMicro) return { nodeId: node.id, title: node.title, state: "learned", blockedBy: [] };
    const unmet = (prerequisiteIds.get(node.id) ?? []).filter((id) => !satisfiesTeachingPrerequisite(input.knowledgeStatuses[id]));
    if (unmet.length && !satisfiesTeachingPrerequisite(input.knowledgeStatuses[node.id])) return { nodeId: node.id, title: node.title, state: "blocked", blockedBy: unmet.map((id) => titleById.get(id) ?? id) };
    return { nodeId: node.id, title: node.title, state: input.knowledgeStatuses[node.id] && input.knowledgeStatuses[node.id] !== "explore" ? "underway" : "eligible", blockedBy: [] };
  });
  const skippedNodeIds = path.filter((item) => item.state === "skipped").map((item) => item.nodeId);
  // Curriculum frontier wins over later historical underway state.
  const frontier=navigationFrontier(input,path);
  const plan={policyVersion:NAVIGATION_POLICY_VERSION,courseId:input.courseId,path,skippedNodeIds,
    ...(input.coursePoints && path.every(item=>input.coursePoints?.[item.nodeId])
      ? {courseStatus:courseStatus(frontier)} : {})};
  const current=input.coursePoints ? frontier.current?.item
    : path.find(item=>item.state!=="learned" && item.state!=="skipped");
  if(!current && frontier.waiting.length){
    const reasons=path.filter(item=>item.state==="blocked").map(item=>
      item.title+" · "+(input.coursePoints?.[item.nodeId]?.blockedBy.length?"需先完成"+item.blockedBy.join("、"):item.blockedBy.join("、")));
    const prerequisiteOnly=frontier.waiting.every(item=>item.reason==="prerequisite");
    return {...plan,nextAction:{kind:"remediation",resourceKind:"course",
      reasonCode:prerequisiteOnly?"teaching_prerequisite_required":"course_waiting",reason:reasons.join("。")}};
  }
  if (!current) {
    const result=frontier.complete ? {reasonCode:"course_route_complete",reason:"当前课程学习内容已完成。"}
      : frontier.state==="elective" ? {reasonCode:"course_route_elective",reason:"本课仅有选学内容，可自选感兴趣的学习点。"}
      : {reasonCode:"course_route_empty",reason:plan.courseStatus?"当前范围暂无学习内容。":"当前路线没有待达成项目目标。"};
    return {...plan,nextAction:{kind:"next",resourceKind:"course",...result}};
  }

  if(current.state==="blocked")return {...plan,nextAction:{kind:"remediation",nodeId:current.nodeId,resourceKind:"course",reasonCode:"teaching_prerequisite_required",reason:`先完成前置要点：${current.blockedBy.join("、")}。`}};

  const nodeId = current.nodeId;
  if(input.coursePoints?.[nodeId]?.readingDue)return {...plan,
    nextAction:{kind:"next",nodeId,resourceKind:"course",reasonCode:"point_reading_required",reason:"请阅读并确认本学习点的正文。"}};
  const taskId=input.coursePoints?.[nodeId]?.nextTaskId;
  if(taskId){
    const cta=input.coursePoints?.[nodeId]?.nextTaskCta;
    return {...plan,nextAction:{kind:"practice",nodeId,resourceKind:"assignment",resourceId:taskId,
      reasonCode:"complete_required_assignment",cta,reason:"已满足任务的学习条件，可以"+(cta??"开始动手")+"。"}};
  }
  const micro = assetsForNode(input.microPaths, nodeId).filter((asset) => !input.completedMicroPathIds.includes(asset.id)).sort((left, right) => left.order-right.order || left.id.localeCompare(right.id))[0];

  if (micro) {
    const underway = current.state==="underway";
    return { ...plan, nextAction: { kind: underway ? "review" : "next", nodeId, resourceKind: "micro", resourceId: micro.id, reasonCode: underway ? "resume_required_micro" : "begin_required_micro", reason: underway ? "继续或复习还没完成的小练习。" : "先从这个要点的小练习开始。" } };
  }
  return { ...plan, nextAction: { kind: "next", nodeId, resourceKind: "course", reasonCode: "learning_content_unavailable", reason: "这一学习节点尚未准备可执行学习内容。" } };
}
