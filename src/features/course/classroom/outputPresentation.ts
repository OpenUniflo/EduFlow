import { fieldSchema, type OutputContract } from "../learningPoints/outputContract";
import type { SelectedOutputs } from "./usePracticeInputs";
import type { PracticeTask } from "./model";

export type OutputSources = readonly {
  id: string; title: string; deliveryId?: string; outputContract?: OutputContract;
}[];

/** Look up labels only in the caller's authorized course edition. Older
 * receipts may have a pinned version but no name, or no task at all. */
export function outputName(row: { task_id?: string; output_id?: string; delivery_id?: string }, sources?: OutputSources) {
  if (row.output_id?.startsWith("@input/")) return "自行提供";
  const source = sources?.find(item => item.id === row.task_id &&
    (!row.delivery_id || !item.deliveryId || row.delivery_id === item.deliveryId));
  const name = source?.outputContract?.outputs.find(item => item.id === row.output_id)?.name;
  return [source?.title, name || "引用成果"].filter(Boolean).join(" · ");
}

export function inputName(input: string, task?: PracticeTask) {
  if (task?.mode === "instruction" && input === "answer") return "回答正文";
  if (input === "workflow") return "工作流";
  const schema = task && fieldSchema(task, "input", input);
  if (schema && "title" in schema && typeof schema.title === "string" && schema.title.trim()) return schema.title;
  const index = task?.outputContract?.references.findIndex(item => item.input === input) ?? -1;
  return index < 0 ? "引用内容" : "输入 " + (index + 1);
}

export const outputText = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value, null, 2);


export function missingQuotedText(selected: SelectedOutputs, text = "") {
  return Object.entries(selected).filter(([, item]) =>
    item.body.type === "text" && !text.includes(String(item.body.value)));
}
