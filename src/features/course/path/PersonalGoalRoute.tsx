import { EvidenceRouteReview } from "./EvidenceRouteReview";

import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { apiRequest } from "@/shared/api/apiClient";
import type { NavigationDecision } from "@/shared/learning/navigation";
import type { PersonalLearningActivity, PersonalLearningStep } from "@/shared/learning/personalLearning";
import { Pill } from "@/shared/ui";
import "./personalGoalRoute.css";

function recordInteraction(decisionId: string, eventType: "shown" | "opened", pathId?: string, assignmentId?: string) {
  return apiRequest("/api/navigation", {
    method: "POST", keepalive: true,
    body: JSON.stringify({ action: "personal-learning-event", decisionId, eventId: crypto.randomUUID(), eventType, pathId, goalAssignmentId: assignmentId ?? null }),
  }).catch(() => undefined);
}

export function PersonalGoalRoute({ decision:initial }: { decision?: NavigationDecision | null }) {
  const location = useLocation();
  const [chosen,setChosen] = useState<{baseId:string;decision:NavigationDecision}>();
  const decision = chosen && chosen.baseId === initial?.decisionId ? chosen.decision : initial;
  const [saving,setSaving] = useState(false);
  const [focusError,setFocusError] = useState("");
  const task = decision?.focusAssignmentId;
  async function changeScope(assignmentId:string) {
    if (!decision || !initial || saving) return;
    setSaving(true);
    setFocusError("");
    try {
      const updated=await apiRequest<NavigationDecision>("/api/navigation", {method:"POST",body:JSON.stringify({
        action:"choose-learning-focus",decisionId:decision.decisionId,goalAssignmentId:assignmentId || null
      })});
      setChosen({baseId:initial.decisionId,decision:updated});
    } catch { setFocusError("学习范围未保存，请重试。"); }
    finally { setSaving(false); }
  }
  const goals = decision?.personalLearning;
  const decisionId = decision?.decisionId;
  const courseGoal = goals?.find(goal => !goal.assignmentId);
  const tasks = goals?.filter(goal => goal.assignmentId) ?? [];
  const displayed = courseGoal ? [tasks.find(goal => goal.assignmentId === task) ?? courseGoal] : (goals ?? []);
  const scope = JSON.stringify(displayed.map(goal => goal.assignmentId ?? null));
  const lastExposure = useRef("");
  useEffect(() => {
    const key = JSON.stringify([decisionId,scope]);
    if (!decisionId || lastExposure.current === key) return;
    lastExposure.current = key;
    const assignments = JSON.parse(scope) as Array<string | null>;
    for (const assignment of assignments) void recordInteraction(decisionId,"shown",undefined,assignment ?? undefined);
  }, [decisionId,scope]);
  if (!displayed.length || !decisionId) return null;
  return <div className="ef-personal-goal-list">{courseGoal && tasks.length > 0 && <label>查看学习范围
    <select value={displayed[0].assignmentId ?? ""} disabled={saving} onChange={event => void changeScope(event.target.value)}>
      <option value="">课程目标</option>{tasks.map(goal => <option value={goal.assignmentId} key={goal.assignmentId}>{goal.title}</option>)}
    </select></label>}{focusError && <p role="alert">{focusError}</p>}{displayed.map((goal) => {
    const course = encodeURIComponent(goal.courseId);
    const current = goal.current;
    const returnTo = `/?object=route&objectCourseId=${course}`;
    const openActivity = (activity: PersonalLearningActivity, nodeId: string, primary = false) => {
      const params = new URLSearchParams({ courseId: goal.courseId, pathId: activity.pathId });
      return <Link key={activity.pathId} className={`ef-ui-btn ef-ui-btn--${primary ? "primary" : "secondary"}`}
        to={`/learn/micro/${encodeURIComponent(nodeId)}?${params}`} state={{ returnTo, recommendationDecisionId: decisionId }}
        onClick={() => void recordInteraction(decisionId, "opened", activity.pathId, goal.assignmentId)}>{activity.title}{activity.alignment === "knowledge" ? " · 相关知识练习" : ""}</Link>;
    };
    const proved = goal.steps.filter(step => step.proof);
    const byCriterion = new Map(goal.steps.map(step => [step.criterionId,step]));
    const remaining = goal.studyRoute
      ? goal.studyRoute.flatMap(ref => { const step=byCriterion.get(ref.criterionId); return step?.version===ref.version ? [step] : []; })
      : goal.steps.filter(step => !step.proof);
    const later = remaining.filter(step => step.criterionId !== current?.criterionId);
    const resourceGaps = remaining.filter(step => step.resourceCoverage &&
      (!step.resourceCoverage.learning || !step.resourceCoverage.independentCheck));
    const renderStep = (step: PersonalLearningStep) => <li key={step.criterionId} data-step-state={step.proof ? "proved" : current?.criterionId === step.criterionId ? "current" : "later"}>
        <strong>{step.title}</strong>
        <Pill tone={step.proof ? "ok" : step.criterionId === current?.criterionId ? "brand" : "quiet"}>
          {step.proof ? (step.proof.kind === "work" ? "由作品证明 · 已免学" : "由检查证明") :
            step.criterionId === current?.criterionId ? "当前待补" : step.blocked ? "先完成前置学习" : "后续"}
        </Pill>
        {!step.proof && step.criterionId !== current?.criterionId && step.recommended && <small>建议活动 · {step.recommended.title}</small>}
        {step.proof && <details><summary>查看证明依据</summary><p>{step.proof.explanation}</p>
          {step.proof.source && <Link to={`/courses/${encodeURIComponent(step.proof.source.courseId)}/assignments/${encodeURIComponent(step.proof.source.assignmentId)}?attemptId=${encodeURIComponent(step.proof.source.attemptId)}`}
            state={{returnTo}}>查看提交记录 · 评价 v{step.proof.source.resultVersion}</Link>}
        </details>}
      </li>;
    return <section className="ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-24 ef-personal-goal" key={JSON.stringify([goal.courseId, goal.assignmentId])} aria-label={goal.title}>
      <h3>{goal.title}</h3>
      {goal.recentReview && <section aria-label="最近作品反馈">
        <strong>{goal.recentReview.title} · {goal.recentReview.passed} / {goal.recentReview.total} 项通过</strong>
        {goal.recentReview.needsRevision.length ? <>
          <p>下一步修改作品：{goal.recentReview.needsRevision.map(item => item.criterion).join("、")}。</p>
          {goal.recentReview.needsRevision.map(item => <p key={item.criterion}>{item.reason}</p>)}
        </> : <p>本次作品的分项要求均已通过。</p>}
        <Link to={`/courses/${course}/assignments/${encodeURIComponent(goal.recentReview.assignmentId)}?attemptId=${encodeURIComponent(goal.recentReview.attemptId)}`}
          state={{returnTo}}>查看作品与逐项评价</Link>
      </section>}
      <p className="ef-personal-goal-reason" role="status">{goal.reason}</p>
      {proved.length > 3 ? <details><summary>已具备 {proved.length} 项</summary><ol>{proved.map(renderStep)}</ol></details> :
        proved.length > 0 && <ol>{proved.map(renderStep)}</ol>}
      {current && <ol>{renderStep(current)}</ol>}
      {current && !current.recommended && <p>当前没有可直接启动的对应活动，本项仍待证明。</p>}
      {current?.recommended ? <div className="ef-personal-goal-actions">
        {openActivity(current.recommended, current.nodeId, true)}
        {current.activities.filter((activity) => activity.pathId !== current.recommended?.pathId && activity.purpose === "check")
          .map((activity) => openActivity(activity, current.nodeId))}
        {current.activities.some((activity) => activity.pathId !== current.recommended?.pathId && activity.purpose !== "check") ?
          <details><summary>换一种学法</summary>
            {current.activities.filter((activity) => activity.pathId !== current.recommended?.pathId && activity.purpose !== "check")
              .map((activity) => openActivity(activity, current.nodeId))}
          </details> : null}
      </div> : null}
      {later.length > 3 ? <details><summary>查看后续 {later.length} 项</summary><ol>{later.map(renderStep)}</ol></details> :
        later.length > 0 && <ol>{later.map(renderStep)}</ol>}
      {resourceGaps.length > 0 && <details><summary>查看资源缺口（{resourceGaps.length} 项标准）</summary>
        <ul>{resourceGaps.map(step => <li key={step.criterionId}><strong>{step.title}</strong>{" · "}
          {[!step.resourceCoverage?.learning && "缺少对应教学活动",
            !step.resourceCoverage?.independentCheck && "缺少独立检查"].filter(Boolean).join("、")}</li>)}</ul>
      </details>}
      {goal.assignmentId && <Link to={`/courses/${course}/assignments/${encodeURIComponent(goal.assignmentId)}`} state={{ returnTo }}>打开作品任务</Link>}
      {location.pathname !== "/" && <Link to={returnTo}>回首页看下一步</Link>}
    </section>;
  })}{courseGoal && <EvidenceRouteReview key={courseGoal.courseId} goal={courseGoal} adopted={decision?.adoptedStudyPlan}/>}</div>;
}
