import { browserModelAccessHelp } from "@/shared/browser/modelEndpoint";
import { deployment } from "@/shared/browser/deploymentFeatures";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button, Card, Pill, TextField } from "@/shared/ui";
import { readModelProviderLibrary, setDefaultModelProvider } from "@/shared/browser/modelProviderStore";
import {
  modelEndpoint, readBrowserModelCopies, removeCloudBrowserModelConfiguration,
  removeLocalBrowserModelConfiguration, saveBrowserModelSettings, saveCloudBrowserModelConfiguration,
  selectBrowserModelSource, checkBrowserModelConnection, type BrowserModelConfiguration,
  type BrowserModelCopies, type BrowserModelSource,
} from "@/shared/browser/modelClient";

const sources = ["local", "cloud"] as const;
const sourceLabel = { local: "此浏览器", cloud: "云端" };
const emptyDraft: BrowserModelConfiguration = { endpoint: "", model: "", key: "", rememberKey: true };
type Panel = BrowserModelSource | "manage" | null;

export function BrowserModelSettingsCard({ accountId }: { accountId: string }) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const headerAction = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState<BrowserModelCopies>();
  const [providerDefault, setProviderDefault] = useState<{ name: string; model: string }>();
  const [panel, setPanel] = useState<Panel>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [confirmRemoval, setConfirmRemoval] = useState<BrowserModelSource>();

  const editor = panel === "local" || panel === "cloud" ? panel : undefined;
  const saved = editor ? copies?.[editor] : undefined;
  const active = copies?.source ? copies[copies.source] : undefined;
  const canManage = Boolean(copies?.local || copies?.cloud || copies?.cloudUnavailable);

  useEffect(() => {
    let active = true;
    void readBrowserModelCopies(accountId, true).then((loaded) => {
      if (active) setCopies(loaded);
    }).catch(() => { if (active) setError("暂时无法读取模型配置。"); });
    void readModelProviderLibrary(accountId).then(library => {
      const binding = library.defaultBinding;
      const provider = library.providers.find(item => item.ref === binding?.providerRef);
      if (active) setProviderDefault(provider && binding ? { name: provider.name, model: binding.modelRef } : undefined);
    }).catch(() => { if (active) setError("暂时无法读取默认模型。"); });
    return () => { active = false; };
  }, [accountId]);

  useEffect(() => {
    const params = new URLSearchParams(search);
    if (!copies || params.get("configureModel") !== "1") return;

    const source = copies.source ?? "local";
    setPanel(copies.cloudUnavailable && !copies.source ? "manage" : source);
    setDraft({ ...emptyDraft, ...copies[source] });
    params.delete("configureModel");
    void navigate({ pathname, search: params.toString(), hash }, { replace: true, preventScrollReset: true });
  }, [copies, hash, navigate, pathname, search]);

  function edit(source: BrowserModelSource) {
    setDraft({ ...emptyDraft, ...copies?.[source] });
    setConfirmRemoval(undefined);
    setError("");
    setStatus("");
    setPanel(source);
  }

  function closePanel() {
    setPanel(null);
    setDraft(emptyDraft);
    setConfirmRemoval(undefined);
    requestAnimationFrame(() => headerAction.current?.querySelector("button")?.focus());
  }

  function togglePanel() {
    setError("");
    setStatus("");
    if (panel) closePanel();
    else if (canManage) setPanel("manage");
    else edit("local");
  }

  async function run(operation: () => Promise<void>, fallback: string) {
    setWorking(true);
    setError("");
    setStatus("");
    try { await operation(); }
    catch (reason) {
      setError(reason instanceof Error && /^请填写/.test(reason.message) ? reason.message : fallback);
    } finally { setWorking(false); }
  }

  function refresh() {
    return run(async () => setCopies(await readBrowserModelCopies(accountId, true)), "暂时无法读取模型配置。");
  }

  function changeEndpoint(value: string) {
    setDraft((current) => {
      if (!saved?.key || current.key !== saved.key) return { ...current, endpoint: value };
      try {
        if (modelEndpoint(value) === saved.endpoint) return { ...current, endpoint: value };
      } catch { /* The address may still be incomplete. */ }
      return { ...current, endpoint: value, key: "" };
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!copies || !editor) return;
    const testing = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    void run(async () => {
      const configuration = { endpoint: modelEndpoint(draft.endpoint), model: draft.model.trim(), key: draft.key.trim() };
      if (!configuration.model) throw new Error("请填写模型名称。");
      if (testing) {
        const result = await checkBrowserModelConnection(configuration);
        setStatus(result.totalTokens === undefined ? "连接成功。模型服务未返回用量。" : `连接成功，用量 ${result.totalTokens} Token。`);
        return;
      }
      if (editor === "local") {
        const local = await saveBrowserModelSettings(accountId, { ...configuration, rememberKey: draft.rememberKey });
        const source = copies.source ?? (copies.cloudUnavailable ? undefined : "local");
        setCopies({ ...copies, local: { ...configuration, ...local }, source });
        setStatus(source === "cloud" ? "已保存到此浏览器，当前仍使用云端配置。" : "已保存到此浏览器。");
      } else {
        await saveCloudBrowserModelConfiguration(accountId, configuration);
        setCopies(await readBrowserModelCopies(accountId));
        setStatus("云端配置已更新。");
      }
      closePanel();
    }, testing ? "连接失败。请检查网络、模型地址、名称和 API Key。" + browserModelAccessHelp : "配置保存失败，请重试。");
  }

  function switchSource(source: BrowserModelSource) {
    if (!copies?.[source]) return;
    void run(async () => {
      await selectBrowserModelSource(accountId, source);
      setCopies({ ...copies, source });
      setStatus(`当前使用${sourceLabel[source]}的配置。`);
    }, "无法切换模型配置，请重试。");
  }

  function syncLocal() {
    if (!copies?.local) return;
    const { endpoint, model, key } = copies.local;
    void run(async () => {
      await saveCloudBrowserModelConfiguration(accountId, { endpoint, model, key });
      setCopies(await readBrowserModelCopies(accountId));
      setStatus(copies.cloud ? "已用此浏览器的配置更新云端。" : "云端副本已保存。");
    }, "云端保存失败，请重试。");
  }

  function remove(source: BrowserModelSource) {
    void run(async () => {
      if (source === "cloud") await removeCloudBrowserModelConfiguration(accountId);
      else await removeLocalBrowserModelConfiguration(accountId);
      const next = await readBrowserModelCopies(accountId);
      setCopies(next);
      setConfirmRemoval(undefined);
      if (!next.local && !next.cloud && !next.cloudUnavailable) closePanel();
      setStatus(`已移除${sourceLabel[source]}的配置。`);
    }, "无法移除配置，请重试。");
  }

  const feedback = <>
    {working && <p className="ef-set-status" role="status">正在处理…</p>}
    {status && <p className="ef-set-status" role="status">{status}</p>}
    {error && <p className="ef-set-model-error" role="alert">{error}</p>}
  </>;

  return (
    <Card tabIndex={-1} className="ef-set-card ef-set-model-card" id="browser-model-settings" aria-labelledby="browser-model-settings-title">
      <div className="ef-set-card-head">
        <h2 id="browser-model-settings-title">AI 模型</h2>
        <span>用于对话、工作流和个人评价</span>
      </div>
      <div className="ef-set-row ef-set-model-summary">
        <div className="ef-set-row-copy" aria-live="polite">
          <b>{providerDefault?.model ?? active?.model ?? (copies ? copies.cloudUnavailable ? "暂时无法确认当前配置" : "尚未配置模型" : error ? "模型配置无法读取" : "正在读取模型配置…")}</b>
          {providerDefault ? <span>当前使用 · {providerDefault.name}</span>
            : active && copies?.source ? <span>当前使用 · {sourceLabel[copies.source]}</span> : null}
        </div>
        <div ref={headerAction}>
          {!copies && error ? <Button variant="secondary" size="32" disabled={working} onClick={() => void refresh()}>重试</Button>
            : <Button variant="secondary" size="32" disabled={!copies || working}
                aria-expanded={Boolean(panel)} aria-controls="browser-model-settings-details" onClick={togglePanel}>
                {panel ? "收起" : canManage ? "管理" : "配置模型"}
              </Button>}
        </div>
      </div>
      <div id="browser-model-settings-details" hidden={!panel}>
        {providerDefault && active ? <div className="ef-set-row">
          <div className="ef-set-row-copy"><b>使用模型副本作为默认</b><span>当前副本 · {active.model}</span></div>
          <Button variant="secondary" size="32" disabled={working} onClick={() => void run(async () => {
            await setDefaultModelProvider(accountId);
            setProviderDefault(undefined);
            setStatus("已改用当前的模型副本。");
          }, "无法切换默认模型，请重试。")}>使用此副本</Button>
        </div> : null}
        {panel === "manage" && copies && <>
          <div className="ef-set-rows">
            {sources.filter(source => deployment.browserModelSyncEnabled || source === "local").map((source) => {
              const configured = copies[source];
              const unavailable = source === "cloud" && copies.cloudUnavailable;
              return <div className="ef-set-row ef-set-model-source" key={source}>
                <div className="ef-set-row-copy">
                  <b>{sourceLabel[source]}</b>
                  <span>{configured?.model ?? (unavailable ? "暂时无法读取" : "未配置")}</span>
                </div>
                <div className="ef-set-model-actions">
                  {copies.source === source && <Pill tone="brand">{providerDefault ? "已选副本" : "正在使用"}</Pill>}
                  {configured && copies.source !== source && <Button variant="secondary" size="32" disabled={working}
                    onClick={() => switchSource(source)}>使用{sourceLabel[source]}</Button>}
                  {unavailable ? <Button variant="secondary" size="32" disabled={working} onClick={() => void refresh()}>重试</Button>
                    : (configured || source === "local") && <Button variant="ghost" size="32" disabled={working}
                      aria-label={`${configured ? "编辑" : "添加"}${sourceLabel[source]}配置`} onClick={() => edit(source)}>
                      {configured ? "编辑" : "添加"}
                    </Button>}
                </div>
              </div>;
            })}
          </div>
          <div className="ef-set-model-tools">
            {deployment.browserModelSyncEnabled ? <p>保存云端副本后，换浏览器登录即可使用。EduFlow 会加密保存，并在取回时解密。</p> : <p>模型配置仅保存在此浏览器。取消记住密钥后，密钥仅在当前会话中有效。</p>}
            <div className="ef-set-model-actions">
              {deployment.browserModelSyncEnabled && copies.local && !copies.cloudUnavailable && <Button variant="secondary" size="32" disabled={working} onClick={syncLocal}>
                {copies.cloud ? "用此浏览器的配置更新云端" : "保存到云端"}
              </Button>}
              {copies.cloud && <Button variant="ghost" size="32" disabled={working} onClick={() => setConfirmRemoval("cloud")}>删除云端副本</Button>}
              {copies.local && <Button variant="ghost" size="32" disabled={working} onClick={() => setConfirmRemoval("local")}>清除此浏览器配置</Button>}
            </div>
            {confirmRemoval && <div className="ef-set-model-actions">
              <span>移除{sourceLabel[confirmRemoval]}的配置？</span>
              <Button variant="secondary" size="32" disabled={working} onClick={() => setConfirmRemoval(undefined)}>取消</Button>
              <Button variant="primary" size="32" disabled={working} onClick={() => remove(confirmRemoval)}>确认移除</Button>
            </div>}
          </div>
        </>}
        {editor && <form className="ef-set-password ef-set-model-form" aria-labelledby="browser-model-form-title" onSubmit={submit}>
          <div className="ef-set-subhead"><b id="browser-model-form-title">{sourceLabel[editor]}的配置</b></div>
          <TextField label="模型 API 地址" type="url" value={draft.endpoint} onChange={(event) => changeEndpoint(event.target.value)}
            hint="填写 OpenAI 兼容基础地址，例如 https://api.openai.com/v1。系统自动追加 /chat/completions，不支持仅提供 /responses 的模型。"
            placeholder="https://example.com/v1" disabled={working} required autoFocus autoCapitalize="none" spellCheck={false} />
          <TextField label="模型名称" value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })}
            disabled={working} required spellCheck={false} />
          <TextField label="API Key" type="password" value={draft.key} onChange={(event) => setDraft({ ...draft, key: event.target.value })}
            disabled={working} autoComplete="off" hint={saved?.key && draft.key === saved.key ? "已保存，可在此替换。" : "无需鉴权的端点可以留空。"} />
          {editor === "local" && <label className="ef-set-model-remember">
            <input type="checkbox" checked={draft.rememberKey ?? true} disabled={working}
              onChange={(event) => setDraft({ ...draft, rememberKey: event.target.checked })} />
            在此浏览器记住 API Key
          </label>}
          <div className="ef-set-form-actions">
            <Button variant="ghost" size="32" disabled={working} onClick={() => { setStatus(""); setError(""); closePanel(); }}>取消</Button>
            <Button type="submit" value="test" variant="secondary" size="32" disabled={working}>测试连接</Button>
            <Button type="submit" value="save" variant="primary" size="32" disabled={working}>
              {editor === "cloud" ? "保存到云端" : "保存到此浏览器"}
            </Button>
          </div>
          {feedback}
        </form>}
      </div>
      {panel === "manage" && feedback}
      <span className="ef-set-model-announcement" role="status">{!panel ? status : ""}</span>
    </Card>
  );
}
