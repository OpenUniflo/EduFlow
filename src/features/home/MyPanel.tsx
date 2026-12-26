import {Fragment} from "react";
import {courseEditionLabel} from "@/shared/learning/courseLocations";
import {ClassPracticeNextLinks,PracticeNextLinks} from "@/features/course/PracticeNextLinks";
import {courseStatusLabel} from "@/shared/learning/courseFrontier";
import {courseGroups} from "@/shared/learning/courseGroups";
import {classPointLabel,pointTimeLabel} from "@/features/course/classroom/courseRelease";
import {coursePreviewEnabled} from "@/shared/atlasVisibility";
import {useStudentCourseCatalog} from "@/features/course/classroom/useStudentCourseCatalog";
import {courseEntryState} from "@/features/course/pages/courseEntry";
import { ArrowLeft, BookOpen, ChevronRight, Lock, UserRound, X } from "lucide-react";
import {Link} from "react-router-dom";
import { Button } from "@/shared/ui/Button";
import type { MockSession } from "@/features/auth/types";
import type { MyCourseNextStep } from "./myPanelProjection";
import { useMyPanelModel } from "./useMyPanelModel";
import "./home.css";

type PanelProps = {
  session: MockSession;
  open: boolean;
  integrated?: boolean;
  loading?: boolean;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  returnCourseId?: string;
  onOpenCourse(courseId: string, origin?: DOMRect): void;
};

export function MyPanel({ session, open, integrated = false, loading = false, onClose, onBack, backLabel = "返回", returnCourseId, onOpenCourse }: PanelProps) {
  const { courses } = useMyPanelModel(session);
  const { groups: classCourses, counts, error } = useStudentCourseCatalog(session, open && session.role === "student");
  const ordinaryCourses = coursePreviewEnabled ? courses : courses.filter(course => !classCourses.some(group => group.courseId === course.id));

  if (!open) return null;
  const grouped=courseGroups([
    ...classCourses.map(group=>({courseId:group.courseId,courseTitle:group.courseTitle,group})),
    ...ordinaryCourses.map(course=>({courseId:course.id,courseTitle:course.title,course}))
  ]);

  return <aside id="ef-my-panel" className="ef-my-panel" aria-label="我的面板" aria-modal="false" data-open="true" aria-busy={loading || undefined}>
    <header className="ef-my-panel-head">
      <span className="ef-my-panel-avatar" aria-hidden="true"><UserRound size={18} /></span>
      <div><h2>我的</h2><p>{session.name}</p></div>
      <div className="ef-my-panel-tools">
        {onBack ? <Button variant="ghost" size="32" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={onBack} aria-label={backLabel}>{backLabel}</Button> : null}
        <button type="button" className="ef-home-icon" autoFocus={integrated && !returnCourseId} onClick={onClose} aria-label="关闭我的面板"><X size={15} /></button>
      </div>
    </header>

    <div className="ef-my-panel-body">
      <section className="ef-my-section" aria-labelledby="my-courses">
        <div className="ef-my-section-head"><h3 id="my-courses"><BookOpen size={14} aria-hidden="true" />当前课程</h3><small>{grouped.length} 门</small></div>
        {error && <small role="alert">班级课程暂时无法读取，请稍后重试。</small>}
        {grouped.map(entry=>{
          const multiple=entry.items.length>1;
          return <div key={entry.id} role="group" aria-label={entry.title}>
          {multiple && <strong>{entry.title}</strong>}
          {entry.items.map(item=>{
          if("group" in item){
          const group=item.group;
          const count=counts.find(row=>row.classId===group.classId && row.courseId===group.courseId && row.revision===group.revision);
          const next=count?.sections?.find(section=>section.id===count.points?.nextPointId);
          const single = count?.sections?.length===1 ? count.sections[0] : undefined;
          const status=count?.points?.courseStatus;
          const gaps=count?.points;
          const pointSummary = single && count?.points
            ? [classPointLabel(count.points,single.id),pointTimeLabel(count.points.times?.[single.id])].filter(Boolean).join(" · ")
            : undefined;
          return <Fragment key={group.key}><Link to={"/classwork/"+group.deliveryId+"/course"} state={courseEntryState("my","/?panel=1")} className="ef-my-row">
            <span>{(!multiple||entry.title!==group.courseTitle) && <strong>{group.courseTitle}</strong>}<small>班级课程 · {group.className} · v{group.revision}</small>
              {count?.points && <small>{count.knowledgeCount ? "已完成 "+count.learnedCount+" / "+count.knowledgeCount+" 个学习点" :
                  count.sections?.length ? "仅选学" : "暂无学习内容"}
                {status && count.knowledgeCount && (status.state==="open" || !pointSummary && status.reasons.length) ? " · "+courseStatusLabel(status) : ""}
                {gaps?.pending.length && (status ? !status.reasons.includes("issue") : !pointSummary) ? " · 有任务待发放" : ""}
                {gaps?.awaitingReview?.length && (status ? !status.reasons.includes("review") : !pointSummary) ? " · 有实践待评价" : ""}</small>}
            {next && !count?.points?.nextPractice && <small>下一步 · {next.title}</small>}
            {pointSummary && <small>{pointSummary}</small>}
            </span><ChevronRight size={14}/>
          </Link>
          {count?.points?.nextPractice && <ClassPracticeNextLinks source="my" next={count.points.nextPractice}
            scope={group.className+" · "+group.courseTitle}/>}
          </Fragment>;
          }
          const course=item.course;
          const next=course.nextStep?.nextPractice;
          return <Fragment key={course.id}><button autoFocus={returnCourseId === course.id} type="button" className="ef-my-row" onClick={(event) => onOpenCourse(course.id, event.currentTarget.getBoundingClientRect())}>
          <span className="ef-my-row-main"><BookOpen size={14} aria-hidden="true" /><span>
            {(!multiple||entry.title!==course.title) && <strong>{course.title}</strong>}
            {multiple && <small>自主学习{course.revision && " · "+courseEditionLabel(course.revision)}</small>}
            {course.unavailable && <small>下一步暂时无法读取</small>}
            {course.nextStep && !next ? <small className="ef-my-course-next">下一步 · {nextStepKindLabel(course.nextStep.kind)}：{course.nextStep.title}</small> : null}
            {coursePreviewEnabled && course.nextStep?.kind==="assignment" && !next && <small>请进入课程核对版本和学习位置</small>}
            <small>{course.total ? <>{coursePreviewEnabled ? "已完成" : "已学"} {course.learned} / {course.total} 个学习点</> : null}
              {course.courseStatus && (!course.total || course.courseStatus.reasons.length>0 || course.courseStatus.started) &&
                (course.total ? " · " : "")+courseStatusLabel(course.courseStatus)}</small>
          </span></span>
          {course.total>0 && <span className="ef-my-course-bar" aria-hidden="true"><i style={{ width: `${Math.round(course.learned / course.total * 100)}%` }} /></span>}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        {next && <PracticeNextLinks next={next} source="my" scope={"自主学习 · "+course.title}/>}
        </Fragment>;
        })}</div>;
        })}
        {!grouped.length && <p className="ef-my-muted">还没有正在学的课程。</p>}
      </section>
    </div>

    <footer className="ef-my-panel-foot"><span><Lock size={12} aria-hidden="true" />仅自己可见</span><span>概览只读</span></footer>
  </aside>;
}

function nextStepKindLabel(kind: MyCourseNextStep["kind"]) {
  if (kind === "micro") return "小练习";
  if (kind === "material") return "资料";
  if (kind === "reading") return "阅读";
  return "实践任务";
}
