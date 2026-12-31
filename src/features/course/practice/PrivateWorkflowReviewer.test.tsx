import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PrivateWorkflowReviewer, SubmissionAttachments } from "./PrivateWorkflowReviewer";

vi.mock("@/shared/api/apiClient", () => ({ apiRequest: vi.fn() }));

it("describes this submission without promising file access", () => {
  const html = renderToStaticMarkup(<PrivateWorkflowReviewer attemptId="sample" />);
  expect(html).toContain("你可以邀请一位教师查看本次提交内容和任务要求。邀请只对这次提交生效。");
  expect(html).not.toContain("附件");
});
it("keeps attachment rows only on historical snapshots with files", () => {
  expect(renderToStaticMarkup(<SubmissionAttachments count={0} />)).toBe("");
  expect(renderToStaticMarkup(<SubmissionAttachments count={2} />)).toContain("2 份原始文件");
});

it("offers no new invitation on the historical review surface",()=>{
  expect(renderToStaticMarkup(<PrivateWorkflowReviewer attemptId="sample" existingOnly/>)).toBe("");
});
