/** Translate only fixed system receipts when presenting an older assistant message. */
export function learnerReceiptText(text: string, kind?: string): string {
  if (kind === "course_creation_brief" && text === "我整理好了你的 Course Creation Brief。你可以继续修改，或进入课程创建页面检查后再创建。") {
    return "课程简报已准备好。你可以调整目标，或打开课程工作区检查并创建课程。";
  }
  return text.replace(/^已将现有课程「(.+)」加入我的课程；未复制 Course identity。$/, "已将「$1」加入我的课程。");
}
