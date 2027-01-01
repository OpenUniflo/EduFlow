import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SubmissionAttachments } from "./SubmissionAttachments";

it("keeps attachment rows only on historical snapshots with files", () => {
  expect(renderToStaticMarkup(<SubmissionAttachments count={0} />)).toBe("");
  expect(renderToStaticMarkup(<SubmissionAttachments count={2} />)).toContain("2 份原始文件");
});
