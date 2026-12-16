import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { MockSession } from "@/features/auth/types";
import { CourseManagementPage } from "@/features/course/pages/CourseManagementPage";

const { state } = vi.hoisted(() => ({
  state: { source: "api", classroom: true, owner: "", pending: 2 },
}));

vi.mock("@/app/services/applicationServices", () => ({
  applicationServices: {
    courseRepository: {
      get catalogSource() { return state.source; },
      listCourseRuntimes: () => [{
        course: { id: "test-course", classScoped: state.classroom, lifecycle: "draft" },
      }],
    },
  },
}));
vi.mock("@/features/assistant/components/EduFlowAssistant", () => ({ EduFlowAssistant: () => null }));
vi.mock("@/features/course/classroom/client", () => ({
  useClassData(action: string, _: unknown, __: number, enabled: boolean, owner: string) {
    if (!enabled) return {};
    state.owner = owner;
    if (action === "groups") return { data: { groups: [
      { courseId: "test-course", classId: "test", className: "测试班", pending: state.pending },
    ] } };
    if (action !== "owned-courses") throw Error(action);
    return { data: { courses: [{
      id: "test-course", title: "测试课程", class_scoped: state.classroom,
      lifecycle: "published", edition: state.classroom ? 4 : undefined,
      chapters: 2, knowledge: 3, tasks: 5,
    }] } };
  },
}));

function renderTeaching(source: string, classroom: boolean) {
  Object.assign(state, { source, classroom, owner: "" });
  const session = { userId: "test-teacher", name: "教师", role: "teacher" } as MockSession;
  return renderToStaticMarkup(
    <MemoryRouter>
      <CourseManagementPage session={session} onLogout={() => {}} />
    </MemoryRouter>,
  );
}

describe("teacher workspace", () => {
  it.each(["api", "snapshot"])("prefers owned editions over the learner projection (%s)", source => {
    const html = renderTeaching(source, true);
    expect(state.owner).toBe("test-teacher");
    expect(html).toContain("教学空间");
    expect(html).toContain("已发布 v4");
    expect(html).toContain("2 章节 · 3 知识点 · 5 动手任务");
    expect(html).toContain("测试班");
    expect(html).toContain("/teaching/submissions?pending=1");
    expect(html).toContain("/teaching/courses/test-course?resume=1");
    expect(html).toContain("/teaching/courses/test-course?student=1");
    expect(html).toContain("/teaching/submissions?course=test-course");
    expect(html).not.toContain("experience=design");
    expect(html).not.toContain("标准课程管理");
  });

  it("keeps the standard editor, preview and management tools for dynamic standard courses", () => {
    const html = renderTeaching("api", false);
    expect(html).toContain('href="/courses/test-course?experience=design"');
    expect(html).toContain('href="/courses/test-course"');
    expect(html).toContain("标准课程管理");
    expect(html).not.toContain("/teaching/courses/test-course");
    expect(renderTeaching("snapshot", false)).not.toContain("标准课程管理");
  });
});
