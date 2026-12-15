import { useActivityOffer } from "@/features/learning/micro/useActivityOffer";
import { EvidenceRouteReview } from "./EvidenceRouteReview";

import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { apiRequest } from "@/shared/api/apiClient";
import type { NavigationDecision } from "@/shared/learning/navigation";
import type { PersonalLearningActivity, PersonalLearningStep } from "@/shared/learning/personalLearning";
import { assessmentWork, hasAssessment } from "@/shared/learning/assessmentResources";
import { Pill } from "@/shared/ui";
import "./personalGoalRoute.css";

export function PersonalGoalRoute({ decision:initial, courseTitle, onGoalSaved }: { courseTitle?: string; onGoalSaved?(decision: NavigationDecision): void; decision?: NavigationDecision | null }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [chosen,setChosen] = useState<{baseId:string;decision:NavigationDecision}>();
  const decision = chosen && chosen.baseId === initial?.decisionId ? chosen.decision : initial;
  const [saving,setSaving] = useState(false);
  const [focusError,setFocusError] = useState("");
  const [browsing, setBrowsing] = useState<{ decisionId: string; assignmentId: string }>();
  const savedFocus = decision?.focusAssignmentId ?? "";
  const task = browsing && browsing.decisionId === decision?.decisionId ? browsing.assignmentId : savedFocus;
  async function changeScope(assignmentId:string) {
    if (!decision || !initial || saving) return;
    setSaving(true);
    setFocusError("");
    try {
      const updated=await apiRequest<NavigationDecision>("/api/navigation", {method:"POST",body:JSON.stringify({
        action:"choose-learning-focus",decisionId:decision.decisionId,goalAssignmentId:assignmentId || null
      })});
      setChosen({baseId:initial.decisionId,decision:updated});
      setBrowsing(undefined);
      onGoalSaved?.(updated);
    } catch { setFocusError("学习范围未保存，请重试。"); }
    finally { setSaving(false); }
  }
  const goals = decision?.personalLearning;
  const decisionId = decision?.decisionId;
  const courseGoal = goals?.find(goal => !goal.assignmentId);
  const tasks = goals?.filter(goal => goal.assignmentId) ?? [];
  const displayed = courseGoal ? [tasks.find(goal => goal.assignmentId === task) ?? courseGoal] : (goals ?? []);
  const offer = useActivityOffer(decisionId,displayed.map(goal=>goal.assignmentId ?? null),"personal_route");
  const alternatives = useActivityOffer(decisionId, displayed.map(goal => goal.assignmentId ?? null), "alternative_list", false);
  if (!displayed.length || !decisionId) return null;
  return <div className="ef-personal-goal-list">{courseGoal && tasks.length > 0 && <div className="ef-scope-controls"><label>查看学习范围
    <select value={displayed[0].assignmentId ?? ""} disabled={saving} onChange={event => { setFocusError(""); setBrowsing({ decisionId, assignmentId: event.target.value }); }}>
      <option value="">课程目标</option>{tasks.map(goal => <option value={goal.assignmentId} key={goal.assignmentId}>{goal.title}</option>)}
    </select></label>
    {task !== savedFocus && <button type="button" className="ef-ui-btn ef-ui-btn--secondary" disabled={saving} onClick={() => void changeScope(task)}>{saving ? "正在保存…" : "设为当前学习目标"}</button>}
    </div>}{(offer.error || alternatives.error) && <p role="alert">{offer.error || alternatives.error}</p>}{focusError && <p role="alert">{focusError}</p>}{displayed.map((goal) => {
    const course = encodeURIComponent(goal.courseId);
    const current = goal.current;
    const returnTo = `/?object=route&objectCourseId=${course}`;
    const openActivity = (activity: PersonalLearningActivity, nodeId: string, primary = false) => {
      const params = new URLSearchParams({ courseId: goal.courseId, pathId: activity.pathId });
      const href = `/learn/micro/${encodeURIComponent(nodeId)}?${params}`;
      return <Link key={activity.pathId} className={`ef-ui-btn ef-ui-btn--${primary ? "primary" : "secondary"}`}
        to={href} onClick={async event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          const visibleOffer = !primary && activity.purpose !== "check" ? alternatives : offer;
          const choice = await visibleOffer.select(activity.pathId,goal.assignmentId ?? null);
          if (!choice) return;
          const check = activity.purpose !== "check" && !activity.alignment && current?.activities.find(item=>item.purpose==="check" && !item.alignment);
          navigate(href,{state:{returnTo,recommendationDecisionId:decisionId,activityChoice:{
            ...choice,posttest:check ? {pathId:check.pathId,title:check.title,nodeId} : undefined
          }}});
        }}>{activity.title}{activity.alignment === "knowledge" ? " · 相关知识练习" : ""}</Link>;
    };
    const proved = goal.steps.filter(step => step.proof);
    const byCriterion = new Map(goal.steps.map(step => [step.criterionId,step]));
    const remaining = goal.studyRoute
      ? goal.studyRoute.flatMap(ref => { const step=byCriterion.get(ref.criterionId); return step?.version===ref.version ? [step] : []; })
      : goal.steps.filter(step => !step.proof);
    const later = remaining.filter(step => step.criterionId !== current?.criterionId);
    const resourceGaps = remaining.filter(step => step.resourceCoverage &&
      (!step.resourceCoverage.learning || !hasAssessment(step.resourceCoverage)));
    const renderStep = (step: PersonalLearningStep) => <li key={step.criterionId} data-step-state={step.proof ? "proved" : current?.criterionId === step.criterionId ? "current" : "later"}>
        <strong>{step.title}</strong>
        <Pill tone={step.proof ? "ok" : step.criterionId === current?.criterionId ? "brand" : "quiet"}>
          {step.proof ? (step.proof.kind === "work" ? "由作品证明 · 已免学" : "由检查证明") :
            step.criterionId === current?.criterionId ? "当前待补" : step.blocked ? "先完成前置学习" : "后续"}
        </Pill>
        {!step.proof && step.criterionId !== current?.criterionId && step.recommended && <small>建议活动 · {step.recommended.title}</small>}
        {!step.proof && assessmentWork(step.resourceCoverage).length > 0 && <details>
          <summary>作品评分依据</summary>
          {assessmentWork(step.resourceCoverage).map(work => <p key={work.assignmentId}>
            {work.rubric}{" · "}<Link to={`/courses/${course}/assignments/${encodeURIComponent(work.assignmentId)}`} state={{returnTo}}>
              查看任务 · {work.title}</Link></p>)}
        </details>}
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
      {current && !current.recommended && !assessmentWork(current.resourceCoverage).length && <p>当前没有可直接启动的对应活动，本项仍待证明。</p>}
      {current?.recommended ? <div className="ef-personal-goal-actions">
        {openActivity(current.recommended, current.nodeId, true)}
        {current.activities.filter((activity) => activity.pathId !== current.recommended?.pathId && activity.purpose === "check")
          .map((activity) => openActivity(activity, current.nodeId))}
        {current.activities.some((activity) => activity.pathId !== current.recommended?.pathId && activity.purpose !== "check") ?
          <details onToggle={event => { if (event.currentTarget.open) void alternatives.show(goal.assignmentId ?? null)?.catch(() => undefined); }}><summary>换一种学法</summary>
            {current.activities.filter((activity) => activity.pathId !== current.recommended?.pathId && activity.purpose !== "check")
              .map((activity) => openActivity(activity, current.nodeId))}
          </details> : null}
      </div> : null}
      {later.length > 3 ? <details><summary>查看后续 {later.length} 项</summary><ol>{later.map(renderStep)}</ol></details> :
        later.length > 0 && <ol>{later.map(renderStep)}</ol>}
      {resourceGaps.length > 0 && <details><summary>暂时缺少学习或评价活动（{resourceGaps.length} 项标准）</summary>
        <ul>{resourceGaps.map(step => <li key={step.criterionId}><strong>{step.title}</strong>{" · "}
          {[!step.resourceCoverage?.learning && "教学活动暂未提供",
            !hasAssessment(step.resourceCoverage) && "暂时无法通过检查或作品证明此项"].filter(Boolean).join("、")}</li>)}</ul>
      </details>}
      {goal.assignmentId && <Link to={`/courses/${course}/assignments/${encodeURIComponent(goal.assignmentId)}`} state={{ returnTo }}>打开作品任务</Link>}
      {location.pathname !== "/" && <Link to={returnTo}>回首页看下一步</Link>}
    </section>;
  })}{courseGoal && <details className="ef-course-replan" key={courseGoal.courseId}><summary>调整整门课路线</summary>
    <h3>{courseTitle || courseGoal.title} · 全课学习标准</h3>
    <EvidenceRouteReview goal={courseGoal} adopted={decision?.adoptedStudyPlan}/>
  </details>}</div>;
}
