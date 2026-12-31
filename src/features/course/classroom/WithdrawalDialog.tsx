import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { practiceWithdrawConfirmation } from "../practice/practiceModel";

export function WithdrawalDialog({ title, revision, createdAt, busy, error, onCancel, onConfirm }: {
  title: string;
  revision: number;
  createdAt: string;
  busy: boolean;
  error?: string;
  onCancel(): void;
  onConfirm(): void;
}) {
  const prompt = practiceWithdrawConfirmation();
  return <ConfirmDialog title={prompt.title} danger busy={busy} error={error}
    cancelLabel="保留提交" confirmLabel="确认撤回" onCancel={onCancel} onConfirm={onConfirm}>
    <p>{title} · 题面 v{revision} · {new Date(createdAt).toLocaleString("zh-CN")}</p>
    <p>{prompt.description}</p>
  </ConfirmDialog>;
}
