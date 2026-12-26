import { coursePreviewEnabled } from "@/shared/atlasVisibility";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { MockSession } from "@/features/auth/types";
import { groupStudentDeliveries } from "@/features/course/classroom/courseCatalog";
import { useStudentCourseCatalog } from "@/features/course/classroom/useStudentCourseCatalog";
import { MyPanel } from "./MyPanel";
import { useMyPanelModel } from "./useMyPanelModel";

vi.mock("./useMyPanelModel", () => ({ useMyPanelModel: vi.fn() }));
vi.mock("@/features/course/classroom/useStudentCourseCatalog", () => ({ useStudentCourseCatalog: vi.fn() }));

const session: MockSession = {
  userId: "student", name: "Student", role: "student", email: "student@example.test",
  capabilities: [], createdAt: "2026-01-01"
};

function renderPanel() {
  return renderToStaticMarkup(
    <MemoryRouter>
      <MyPanel session={session} open onClose={vi.fn()} onOpenCourse={vi.fn()} />
    </MemoryRouter>
  );
}

it("shows only current courses, keeping the class link and ordinary course next step and progress", () => {
  const deliveries = [{
    id: "delivery", taskId: "task", roundNumber: 1, classId: "class", className: "Sample",
    courseId: "shared", courseTitle: "Class course", revision: 2, publishedAt: "2026-01-01",
    started: true, title: "Active task", latest: null
  }];
  vi.mocked(useStudentCourseCatalog).mockReturnValue({ groups: groupStudentDeliveries(deliveries), deliveries, counts: [] });
  const course = { id: "personal", title: "Personal course", learned: 1, total: 4, updatedAt: "2026-01-01" };
  vi.mocked(useMyPanelModel).mockReturnValue({ courses: [
    { ...course, id: "shared", title: "Self-study edition" },
    { ...course, nextStep: { kind: "assignment", title: "Next assignment" } }
  ] });

  const html = renderPanel();
  expect(html.match(/<section\b/g)).toHaveLength(1);
  expect(html).toContain("当前课程");
  expect(html).toContain("2 门");
  expect(html).toContain('href="/classwork/delivery/course"');
  expect(html).toContain("班级课程 · Sample · v2");
  expect(html).toContain("下一步 · 实践任务：Next assignment");
  expect(html).toContain(coursePreviewEnabled ? "已完成 1 / 4 个学习点" : "已学 1 / 4 个学习点");
  // A66 keeps both grants inside a single course group in Preview.
  expect(html.match(/role="group"/g)).toHaveLength(2);
  expect(html.match(/Self-study edition/g) ?? []).toHaveLength(coursePreviewEnabled ? 1 : 0);
  expect(html.includes("自主学习")).toBe(coursePreviewEnabled);
  expect(html).not.toMatch(/Active task|任务状态|最近(知识)?学习/);
});

it("shows just the course empty state when there are no courses", () => {
  vi.mocked(useStudentCourseCatalog).mockReturnValue({ groups: [], deliveries: [], counts: [] });
  vi.mocked(useMyPanelModel).mockReturnValue({ courses: [] });
  const html = renderPanel();
  expect(html).toContain("还没有正在学的课程。");
  expect(html).not.toMatch(/任务状态|最近(知识)?学习|没有需要处理的任务|没有学习记录/);
});

it("keeps two learning scopes for one course with separate completion and review summaries",()=>{
  const grants=["A","B"].map((classId,i)=>({
    id:"access-"+classId,classId,courseId:"course",className:classId,courseTitle:"Course",
    revision:i+1,publishedAt:"2026-01-01",
  }));
  vi.mocked(useMyPanelModel).mockReturnValue({courses:[]});
  vi.mocked(useStudentCourseCatalog).mockReturnValue({groups:groupStudentDeliveries([],grants),deliveries:[],
    counts:grants.map(({classId,courseId,revision},i)=>({
      classId,courseId,revision,chapterCount:1,knowledgeCount:2,learnedCount:i,
      points:{learned:i?["point"]:[],learning:[],optional:[],pending:i?[]:["pending"],awaitingReview:i?["review"]:[]},
    }))});
  const html=renderPanel();
  expect(html).toContain("已完成 0 / 2 个学习点 · 有任务待发放");
  expect(html).toContain("已完成 1 / 2 个学习点 · 有实践待评价");
  for(const id of ["A","B"]) expect(html).toContain("/classwork/access-"+id+"/course");
  vi.mocked(useMyPanelModel).mockReturnValue({courses:(["empty","elective","blocked"] as const).map(state=>({
    id:state,title:state,learned:0,total:state==="blocked"?1:0,updatedAt:"2026-01-01",
    courseStatus:{state,started:false,requiredCount:state==="blocked"?1:0,completedCount:0,reasons:state==="blocked"?["prerequisite"]:[]},
  }))});
  const mixed=renderPanel();
  for(const label of ["暂无学习内容","仅选学","前置未完成"]) expect(mixed).toContain(label);
  expect(mixed).not.toMatch(/0\s*\/\s*0/);
  vi.mocked(useStudentCourseCatalog).mockReturnValue({groups:groupStudentDeliveries([],grants),deliveries:[],
    counts:grants.map(({classId,courseId,revision},i)=>({
      classId,courseId,revision,chapterCount:1,knowledgeCount:1,learnedCount:0,
      sections:[{id:"point",title:"Next",chapter:"Chapter",chapterId:"ch"}],
      points:{learned:[],learning:["point"],optional:[],pending:["point"],
        ...(i?{waits:{point:"issue" as const}}:{nextPointId:"point",nextTaskId:"started"}),
        courseStatus:{state:i?"waiting":"open",started:true,requiredCount:1,completedCount:0,reasons:i?["issue"]:[]}},
    }))});
  const underway=renderPanel();
  expect(underway).toContain("已完成 0 / 1 个学习点 · 进行中 · 有任务待发放");
  expect(underway).toContain("学习中");
  expect(underway.match(/>待发放</g)).toHaveLength(1);
});
