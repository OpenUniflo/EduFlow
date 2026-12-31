import { browserModels } from "@/shared/browser/release";
import { showSocialPreview } from "@/shared/browser/socialPreview";

// The rail and global search must offer the same visible destinations.
export const settingsSections = [
  { id: "account", label: "账户", target: "settings-account" },
  ...(browserModels ? [{ id: "model", label: "AI 模型", target: "browser-model-settings" } as const] : []),
  ...(showSocialPreview() ? [{ id: "notifications", label: "通知", target: "settings-notifications" } as const] : []),
  { id: "privacy", label: "隐私", target: "settings-privacy" }
] as const;
