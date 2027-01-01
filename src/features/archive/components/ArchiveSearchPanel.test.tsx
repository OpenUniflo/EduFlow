import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ArchiveCourse } from "../model/atlasModel";
import { ArchiveCourseRows } from "./ArchiveChrome";

it("keeps both class and self-study recommendations out of course rows and offers drafts as previews", () => {
  const course: ArchiveCourse = {
    id: "a", title: "一", description: "", state: "active", progress: 25, requiredCount: 4, completedCount: 1,
    chapterCount: 1, knowledgeCount: 4, assignmentCount: 1, coveredKnowledgeIds: [], nextLabel: "下一步", updatedAt: "",
    nextPractice: {title:"自学推荐", action:"打开练习", courseId:"a", assignmentId:"task", links:[]}
  };
  const classroom = { deliveryId:"d", classId:"c", className:"一班", courseId:"a", revision:2,
    nextPractice:{accessId:"grant", classId:"c", courseId:"a", revision:2, taskId:"task", deliveryId:"d",
      roundId:"r", roundNumber:1, pointId:"p", title:"班级推荐", action:"开始实践任务", places:[]} };
  const html = renderToStaticMarkup(<ArchiveCourseRows courses={[
    course, {...course,id:"b",classroom}, {...course,id:"draft",state:"draft",nextPractice:undefined}
  ]} onFocusCourse={vi.fn()} onOpenCourse={vi.fn()}/>);
  expect(html.match(/ef-archive-course-mini-row/g)).toHaveLength(3);
  expect(html.match(/25%/g)).toHaveLength(2);
  expect(html).toContain("一班 · v2");
  expect(html).toContain("预览课程");
  expect(html).not.toMatch(/推荐|下一步|ef-practice-next/);
});
