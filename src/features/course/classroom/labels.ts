import {coursePreviewEnabled} from "@/shared/atlasVisibility";

/** UI names only. Historical receipts and stored course text stay untouched. */
export const pointLabel=coursePreviewEnabled?"学习点":"知识点";
export const practiceLabel=coursePreviewEnabled?"实践任务":"动手任务";
