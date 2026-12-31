import { showSocialPreview } from "@/shared/browser/socialPreview";
import { deployment } from "@/shared/browser/deploymentFeatures";
import { manageFiles } from "@/features/workflow/browser/localFiles";
import type { FileRef } from "@/features/workflow/domain/v2/files";
import { BrowserModelSettingsCard } from "./BrowserModelSettingsCard";
import { browserModels } from "@/shared/browser/release";
import { LearningDataConsent } from "./LearningDataConsent";
import { useLocation, useNavigate } from "react-router-dom";
import { settingsSections } from "../settingsSections";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Bell, KeyRound, Lock, MonitorSmartphone, Search, ShieldCheck, Sparkles, UserRound } from "lucide-react";
import { useAuth } from "@/features/auth/AuthContext";
import { roleLabel } from "@/features/auth/roles";
import type { MockSession } from "@/features/auth/types";
import { Avatar, Button, Card, Pill, PreviewBadge, SegmentedControl, Switch, TextField, openCommandPalette } from "@/shared/ui";
import { updateDisplayName } from "../settingsApi";
import { validateDisplayName, validatePasswordChange } from "../model/settingsForm";
import type { ProfileVisibility, SettingsPreview } from "../model/settingsPreview";
import "./settingsPage.css";

const sectionIcons = { account: UserRound, model: Sparkles, notifications: Bell, privacy: ShieldCheck };

const VISIBILITY_OPTIONS: Array<{ value: ProfileVisibility; label: string; description: string }> = [
  { value: "private", label: "仅自己", description: "默认" },
  { value: "followers", label: "关注我的人", description: "单向关注" },
  { value: "organization", label: "本组织", description: "示例组织" },
  { value: "link", label: "拿到链接的人", description: "可撤销" }
];

const VISIBILITY_LABELS: Record<ProfileVisibility, string> = {
  private: "仅自己",
  followers: "关注我的人",
  organization: "本组织",
  link: "拿到链接的人"
};

function messageOf(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  return /[\u4e00-\u9fa5]/.test(message) ? message : fallback;
}

export type SettingsPageProps = {
  session: MockSession;
  preview: SettingsPreview;
  onDisplayNameChange?: (displayName: string) => void;
};

export function SettingsPage({ session, preview, onDisplayNameChange }: SettingsPageProps) {
  const { changePassword } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const section = settingsSections.find(item => "#" + item.target === location.hash);
  const active = section?.id ?? "account";
  const passwordForm = useRef<HTMLFormElement>(null);
  const passwordButton = useRef<HTMLButtonElement | null>(null);
  const [displayName, setDisplayName] = useState(session.name);
  const [nameDraft, setNameDraft] = useState(session.name);
  const [nameEditing, setNameEditing] = useState(false);
  const [nameError, setNameError] = useState("");
  const [nameStatus, setNameStatus] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordStatus, setPasswordStatus] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [notifications, setNotifications] = useState(() => preview.notifications.map((item) => ({ ...item })));
  const [privacy, setPrivacy] = useState(() => ({ ...preview.privacy }));

  useEffect(() => {
    setDisplayName(session.name);
    setNameDraft(session.name);
  }, [session.name]);

  const role = roleLabel(session.role);
  const emailVerified = Boolean(session.emailVerified);

  useLayoutEffect(() => {
    if (!section) return;
    const target = document.getElementById(section.target);
    target?.focus({ preventScroll: true });
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
  }, [section, location.key]);

  useLayoutEffect(() => {
    const target = passwordOpen ? passwordForm.current?.querySelector("input") : passwordButton.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    (passwordForm.current ?? target).scrollIntoView({ behavior: "instant", block: passwordOpen ? "start" : "nearest" });
    if (!passwordOpen) passwordButton.current = null;
  }, [passwordOpen]);

  async function saveDisplayName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateDisplayName(nameDraft);
    if (validation) {
      setNameError(validation);
      return;
    }
    setNameError("");
    setNameStatus("");
    setSavingName(true);
    try {
      const saved = await updateDisplayName(nameDraft.trim());
      setDisplayName(saved);
      setNameDraft(saved);
      setNameEditing(false);
      setNameStatus("显示名称已保存。");
      onDisplayNameChange?.(saved);
    } catch (error) {
      setNameError(messageOf(error, "保存失败，请稍后重试。"));
    } finally {
      setSavingName(false);
    }
  }

  function cancelNameEdit() {
    setNameEditing(false);
    setNameDraft(displayName);
    setNameError("");
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validatePasswordChange({ currentPassword, newPassword, confirmPassword });
    if (validation) {
      setPasswordError(validation);
      return;
    }
    setPasswordError("");
    setPasswordStatus("");
    setChangingPassword(true);
    try {
      await changePassword({ currentPassword, newPassword });
      setPasswordOpen(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordStatus("密码已更新，下次登录请使用新密码。");
    } catch (error) {
      setPasswordError(messageOf(error, "密码更新失败，请稍后重试。"));
    } finally {
      setChangingPassword(false);
    }
  }

  function cancelPasswordEdit() {
    setPasswordOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError("");
  }

  return (
    <main className="ef-set-page">
      <header className="ef-set-head">
        <div className="ef-set-head-copy">
          <div className="ef-set-crumb"><span>设置</span><span aria-hidden="true">/</span><b>账户与偏好</b></div>
          <h1>设置</h1>
          <span className="ef-set-sub">{displayName} · {role}</span>
        </div>
        <div className="ef-set-head-actions">
          <Button
            size="32"
            variant="secondary"
            icon={<Search size={14} aria-hidden />}
            onClick={() => openCommandPalette({ source: "settings" })}
          >
            搜索设置 <kbd>⌘K</kbd>
          </Button>
        </div>
      </header>

      <div className="ef-set-grid">
        <nav className="ef-set-rail" aria-label="设置分类">
          {settingsSections.map((category) => {
            const Icon = sectionIcons[category.id];
            return (
              <button key={category.id} type="button" className={active === category.id ? "is-on" : ""} aria-current={active === category.id ? "true" : undefined} onClick={() => navigate({ search: location.search, hash: "#" + category.target }, { replace: true, preventScrollReset: true })}>
                <Icon size={17} aria-hidden />
                {category.label}
              </button>
            );
          })}
        </nav>

        <div className="ef-set-content">
          {browserModels ? <BrowserModelSettingsCard key={session.userId} accountId={session.userId} /> : null}
          {deployment.workflowFileMode === "local" && <LocalFiles key={"files-" + session.userId} account={session.userId}/>}
          <Card tabIndex={-1} className="ef-set-card" id="settings-account" aria-labelledby="settings-account-title">
            <div className="ef-set-card-head">
              <h2 id="settings-account-title">账户</h2>
              <span>登录方式与角色</span>
            </div>
            <div className="ef-set-account">
              <Avatar name={displayName} size={40} personColor="me" decorative />
              <div className="ef-set-account-copy">
                <b>{displayName}</b>
                <span>{session.email} · {role}</span>
              </div>
              <Button size="32" variant="secondary" icon={<KeyRound size={14} aria-hidden />} aria-expanded={passwordOpen}
                aria-controls={passwordOpen ? "settings-password-form" : undefined} disabled={changingPassword}
                onClick={event => {
                  if (passwordOpen) return cancelPasswordEdit();
                  passwordButton.current = event.currentTarget;
                  setPasswordOpen(true);
                  setPasswordError("");
                  setPasswordStatus("");
                }}>
                修改密码
              </Button>
            </div>
            <div className="ef-set-rows">
              {nameEditing ? (
                <form className="ef-set-name-form" onSubmit={saveDisplayName} aria-label="编辑显示名称">
                  <TextField
                    label="显示名称"
                    value={nameDraft}
                    onChange={(event) => { setNameDraft(event.target.value); setNameError(""); }}
                    autoFocus
                    maxLength={40}
                    error={nameError || undefined}
                    hint="仅自己可修改，保存后立即生效"
                  />
                  <div className="ef-set-form-actions">
                    <Button size="32" variant="ghost" onClick={cancelNameEdit}>取消</Button>
                    <Button size="32" variant="primary" type="submit" loading={savingName}>保存</Button>
                  </div>
                </form>
              ) : (
                <div className="ef-set-row">
                  <div className="ef-set-row-copy"><b>显示名称</b><span>{displayName}</span></div>
                  <Button size="32" variant="ghost" onClick={() => { setNameEditing(true); setNameDraft(displayName); setNameError(""); setNameStatus(""); }}>编辑</Button>
                </div>
              )}
              <div className="ef-set-row">
                <div className="ef-set-row-copy"><b>邮箱</b><span>{session.email}</span></div>
                <Pill tone={emailVerified ? "ok" : "warn"}>{emailVerified ? "已验证" : "未验证"}</Pill>
              </div>
            </div>
            {nameStatus ? <p className="ef-set-status" role="status">{nameStatus}</p> : null}
            {passwordStatus ? <p className="ef-set-status" role="status">{passwordStatus}</p> : null}
            {passwordOpen ? (
              <form ref={passwordForm} id="settings-password-form" className="ef-set-password" onSubmit={submitPassword} aria-label="修改密码"
                onKeyDown={event => {
                  if (event.key !== "Escape" || event.nativeEvent.isComposing || changingPassword) return;
                  event.preventDefault();
                  event.stopPropagation();
                  cancelPasswordEdit();
                }}>
                <div className="ef-set-subhead"><b>修改密码</b><span>先用当前密码重新验证身份</span></div>
                <div className="ef-set-password-fields">
                  <TextField label="当前密码" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => { setCurrentPassword(event.target.value); setPasswordError(""); }} required />
                  <TextField label="新密码" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => { setNewPassword(event.target.value); setPasswordError(""); }} hint="至少 8 位，包含字母和数字" required />
                  <TextField label="确认新密码" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => { setConfirmPassword(event.target.value); setPasswordError(""); }} required />
                </div>
                {passwordError ? <p className="ef-set-error" role="alert">{passwordError}</p> : null}
                <div className="ef-set-form-actions">
                  <Button size="32" variant="ghost" disabled={changingPassword} onClick={cancelPasswordEdit}>取消</Button>
                  <Button size="32" variant="primary" type="submit" loading={changingPassword}>更新密码</Button>
                </div>
              </form>
            ) : null}
          </Card>

          {showSocialPreview() && <>
          <Card className="ef-set-card" id="settings-devices" aria-labelledby="settings-devices-title" data-preview="sample">
            <div className="ef-set-card-head">
              <h2 id="settings-devices-title">登录设备</h2>
              <PreviewBadge />
            </div>
            <div className="ef-set-rows">
              {preview.devices.map((device) => (
                <div className="ef-set-row" key={device.id}>
                  <div className="ef-set-device-icon"><MonitorSmartphone size={18} aria-hidden /></div>
                  <div className="ef-set-row-copy"><b>{device.name}</b><span>{device.detail}</span></div>
                  <Pill tone={device.current ? "ok" : "quiet"}>{device.current ? "当前设备" : "示例设备"}</Pill>
                </div>
              ))}
            </div>
          </Card>

          <Card tabIndex={-1} className="ef-set-card" id="settings-notifications" aria-labelledby="settings-notifications-title" data-preview="sample">
            <div className="ef-set-card-head">
              <h2 id="settings-notifications-title">通知</h2>
              <PreviewBadge />
            </div>
            <div className="ef-set-rows">
              {notifications.map((item) => (
                <div className="ef-set-row" key={item.id}>
                  <div className="ef-set-row-copy"><b>{item.label}</b><span>{item.description}</span></div>
                  <Switch label={item.label} checked={item.enabled} onChange={(checked) => setNotifications((list) => list.map((entry) => entry.id === item.id ? { ...entry, enabled: checked } : entry))} />
                </div>
              ))}
            </div>
            <p className="ef-set-preview-note"><Lock size={12} aria-hidden />预览开关只改变本页显示，不会保存，也不会发出请求。</p>
          </Card>

          <Card className="ef-set-card" aria-labelledby="settings-preview-privacy" data-preview="sample">
            <div className="ef-set-card-head">
              <h2 id="settings-preview-privacy">档案分享</h2>
              <PreviewBadge />
            </div>
            <div className="ef-set-row">
              <div className="ef-set-row-copy"><b>档案可见范围</b><span>控制谁能看到你的学习进度与作品</span></div>
              <Pill tone="quiet">{VISIBILITY_LABELS[privacy.visibility]}</Pill>
            </div>
            <SegmentedControl cards label="档案可见范围" value={privacy.visibility} options={VISIBILITY_OPTIONS} onChange={(visibility) => setPrivacy((value) => ({ ...value, visibility }))} />
            <div className="ef-set-rows">
              {([
                ["learningProgress", "学习进度", "已学 / 在学节点与课程进度"],
                ["works", "作品与实践成果", "工作流、提交与评价结论"],
                ["heatmap", "学习热力图", "按天的学习活动"],
                ["capabilityOverview", "能力概览", "按领域的能力分布"]
              ] as const).map(([key, label, description]) => (
                <div className="ef-set-row" key={key}>
                  <div className="ef-set-row-copy"><b>{label}</b><span>{description}</span></div>
                  <Switch label={label} checked={privacy[key]} onChange={(checked) => setPrivacy((value) => ({ ...value, [key]: checked }))} />
                </div>
              ))}
            </div>
            <div className="ef-set-never">
              <Lock size={14} aria-hidden />
              <span><b>永不展示：</b>分数、失败尝试、对话内容、AI 评价细节、未完成提交。分享链接可以随时撤销。</span>
            </div>
          </Card>
          </>}
          <Card tabIndex={-1} className="ef-set-card" id="settings-privacy" aria-labelledby="settings-privacy-title">
            <div className="ef-set-card-head"><h2 id="settings-privacy-title">隐私</h2></div>
            <LearningDataConsent />
          </Card>
        </div>
      </div>
    </main>
  );
}

function LocalFiles({ account }: { account: string }) {
  const [files, setFiles] = useState<FileRef[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void manageFiles(account).then(items => { if (active) setFiles(items); })
      .catch(() => { if (active) setError("暂时无法读取本机文件。"); });
    return () => { active = false; };
  }, [account]);
  async function remove(key: string) {
    if (!window.confirm(key === "unused" ? "清理保存超过一小时且未关联到本机记录的文件？" : "删除本机文件？下次运行时需重新选择。")) return;
    setBusy(true);
    setError("");
    try { setFiles(await manageFiles(account, key)); }
    catch { setError("未能清理文件，请重试。"); }
    finally { setBusy(false); }
  }
  const size = (value: number) => value < 1024 ? value + " B" : Math.ceil(value / 1024).toLocaleString() + " KB";
  return <Card className="ef-set-card" aria-label="本机工作流文件">
    <div className="ef-set-card-head"><h2>本机工作流文件</h2><span>{files.length} 份 · {size(files.reduce((sum, file) => sum + file.size, 0))}</span></div>
    <p>仅保存在此浏览器，清除数据或更换设备后需重新选择。最近一小时内的文件不会被自动清理。</p>
    {error && <p role="alert">{error}</p>}
    {!!files.length && <details><summary>管理文件</summary>
      {files.map(file => <div key={file.id} className="ef-set-model-actions">
        <span style={{overflowWrap:"anywhere"}}>{file.name} · {size(file.size)}</span>
        <Button variant="ghost" size="32" disabled={busy} onClick={() => void remove(file.id)}>删除</Button>
      </div>)}
      <Button variant="secondary" size="32" disabled={busy} onClick={() => void remove("unused")}>清理无关联文件</Button>
    </details>}
  </Card>;
}
