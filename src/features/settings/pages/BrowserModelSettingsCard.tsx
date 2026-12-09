import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Card, TextField } from "@/shared/ui";
import {
  modelEndpoint, readBrowserModelConfiguration, readLocalBrowserModelConfiguration,
  removeCloudBrowserModelConfiguration, saveBrowserModelSettings, saveCloudBrowserModelConfiguration,
  streamBrowserModel, type BrowserModelConfiguration,
} from "@/shared/browser/modelClient";

export function BrowserModelSettingsCard({ accountId }: { accountId: string }) {
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [keyEndpoint, setKeyEndpoint] = useState("");
  const [rememberKey, setRememberKey] = useState(false);
  const [syncCloud, setSyncCloud] = useState(false);
  const [cloudSaved, setCloudSaved] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const applyConfiguration = useCallback((settings?: BrowserModelConfiguration) => {
    setEndpoint(settings?.endpoint ?? "");
    setModel(settings?.model ?? "");
    setKey(settings?.key ?? "");
    setKeyEndpoint(settings?.key ? settings.endpoint : "");
    setRememberKey(settings?.rememberKey ?? false);
    setSyncCloud(settings?.cloudSync ?? false);
    setCloudSaved(settings?.cloudSync ?? false);
  }, []);

  useEffect(() => {
    let active = true;
    void readBrowserModelConfiguration(accountId).then((settings) => {
      if (active) applyConfiguration(settings);
    }).catch(() => { if (active) setError("模型设置暂时无法读取。"); });
    return () => { active = false; };
  }, [accountId, applyConfiguration]);

  function changeEndpoint(next: string) {
    setEndpoint(next);
    if (!keyEndpoint) return;
    try {
      if (modelEndpoint(next) === keyEndpoint) return;
    } catch { /* The user may be in the middle of editing the address. */ }
    setKey("");
    setKeyEndpoint("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const testConnection = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    setWorking(true);
    setError("");
    setStatus("");
    try {
      const configuration = { endpoint: modelEndpoint(endpoint), model: model.trim(), key: key.trim() };
      if (!configuration.model) throw new Error("请填写模型名称。");
      if (syncCloud && !testConnection) {
        await saveCloudBrowserModelConfiguration(accountId, configuration);
        applyConfiguration({ ...configuration, cloudSync: true });
        setStatus("模型配置已同步到云端。");
        return;
      }
      if (!syncCloud) {
        const saved = await saveBrowserModelSettings(accountId, { ...configuration, rememberKey });
        applyConfiguration({ ...configuration, ...saved });
      }
      if (testConnection) {
        const result = await streamBrowserModel({
          configuration,
          messages: [{ role: "user", content: "Reply with OK." }],
          maxOutputTokens: 16,
          signal: AbortSignal.timeout(25_000),
        });
        const tokens = result.totalTokens;
        setStatus(tokens === undefined ? "浏览器连接成功。模型服务未返回 Token 用量。" : `浏览器连接成功，用量 ${tokens} Token。`);
      } else {
        setStatus(rememberKey && configuration.key ? "本机模型配置已保存，此浏览器已记住 API Key。" : "本机模型配置已保存。");
      }
    } catch (reason) {
      const message = reason instanceof Error && /^请(填写|检查|重新)/.test(reason.message) ? reason.message : undefined;
      setError(message ?? (testConnection
        ? "连接失败。请检查端点、密钥和跨域设置。使用本机或局域网模型时，请在浏览器的站点权限中允许访问。"
        : syncCloud ? "云端保存失败，请重试。" : "本机保存失败，请重试。"));
    } finally {
      setWorking(false);
    }
  }

  async function removeCloudSettings() {
    setWorking(true);
    setError("");
    setStatus("");
    try {
      await removeCloudBrowserModelConfiguration(accountId);
      applyConfiguration(await readLocalBrowserModelConfiguration(accountId).catch(() => undefined));
      setStatus("已移除云端模型配置。");
    } catch {
      setError("无法移除云端模型配置，请重试。");
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card className="ef-set-card" id="browser-model-settings" aria-labelledby="browser-model-settings-title">
      <div className="ef-set-card-head">
        <h2 id="browser-model-settings-title">本机 AI 模型</h2>
        <span>对话、工作流和个人评价</span>
      </div>
      <form className="ef-set-password ef-set-model-form" onSubmit={(event) => void save(event)}>
        <TextField label="模型 API 地址" type="url" value={endpoint} onChange={(event) => changeEndpoint(event.target.value)}
          placeholder="https://example.com/v1" required autoCapitalize="none" spellCheck={false} />
        <TextField label="模型名称" value={model} onChange={(event) => setModel(event.target.value)} required spellCheck={false} />
        <TextField label="API Key" type="password" value={key} onChange={(event) => setKey(event.target.value)}
          autoComplete="off" hint="无需鉴权的端点可以留空。" />
        <div className="ef-set-model-storage">
          <label>
            <input type="checkbox" checked={rememberKey} disabled={working || syncCloud}
              aria-describedby="browser-model-key-storage-hint" onChange={(event) => setRememberKey(event.target.checked)} />
            <span>在此浏览器记住 API Key</span>
          </label>
          <p id="browser-model-key-storage-hint">保存后，当前 EduFlow 账号可在此浏览器继续使用。取消勾选并保存可移除已记住的密钥。</p>
        </div>
        <div className="ef-set-model-storage">
          <label>
            <input type="checkbox" checked={syncCloud} disabled={working || cloudSaved}
              aria-describedby="browser-model-cloud-storage-hint" onChange={(event) => {
                setSyncCloud(event.target.checked);
                if (event.target.checked) setRememberKey(false);
              }} />
            <span>同步模型配置到云端</span>
          </label>
          <p id="browser-model-cloud-storage-hint">加密保存模型地址、名称和 API Key。用同一账号在其他浏览器登录后可直接使用。</p>
        </div>
        <div className="ef-set-form-actions">
          {cloudSaved && <Button type="button" size="32" variant="secondary" disabled={working} onClick={() => void removeCloudSettings()}>
            关闭云端同步
          </Button>}
          <Button type="submit" value="test" size="32" variant="secondary" disabled={working}>测试连接</Button>
          <Button type="submit" size="32" variant="primary" loading={working}>保存配置</Button>
        </div>
        {status ? <p className="ef-set-status" role="status">{status}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
      </form>
    </Card>
  );
}
