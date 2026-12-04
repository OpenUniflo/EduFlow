import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, TextField } from "@/shared/ui";
import { readBrowserModelConfiguration, saveBrowserModelSettings, streamBrowserModel } from "@/shared/browser/modelClient";

export function BrowserModelSettingsCard({ accountId }: { accountId: string }) {
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    let active = true;
    void readBrowserModelConfiguration(accountId).then((settings) => {
      if (!active) return;
      setEndpoint(settings?.endpoint ?? "");
      setModel(settings?.model ?? "");
      setKey(settings?.key ?? "");
    }).catch(() => { if (active) setError("本机模型设置无法读取。"); });
    return () => { active = false; };
  }, [accountId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const testConnection = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    setWorking(true);
    setError("");
    setStatus("");
    try {
      const saved = await saveBrowserModelSettings(accountId, { endpoint, model, key });
      setEndpoint(saved.endpoint);
      setModel(saved.model);
      if (testConnection) {
        const result = await streamBrowserModel({
          configuration: { ...saved, key: key.trim() },
          messages: [{ role: "user", content: "Reply with OK." }],
          maxOutputTokens: 16,
          signal: AbortSignal.timeout(25_000),
        });
        const tokens = result.totalTokens;
        setStatus(tokens === undefined ? "浏览器连接成功。模型服务未返回 Token 用量。" : `浏览器连接成功，用量 ${tokens} Token。`);
      } else setStatus("本机模型配置已保存。");
    } catch (reason) {
      const message = reason instanceof Error && /^(请填写)/.test(reason.message) ? reason.message : undefined;
      setError(message ?? "连接失败。请检查端点、密钥和跨域设置。使用本机或局域网模型时，请在浏览器的站点权限中允许访问。");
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
        <TextField label="模型 API 地址" type="url" value={endpoint} onChange={(event) => setEndpoint(event.target.value)}
          placeholder="https://example.com/v1" required autoCapitalize="none" spellCheck={false} />
        <TextField label="模型名称" value={model} onChange={(event) => setModel(event.target.value)} required spellCheck={false} />
        <TextField label="API Key" type="password" value={key} onChange={(event) => setKey(event.target.value)}
          autoComplete="off" hint="仅保留在当前网页会话。无需鉴权的端点可以留空。" />
        <div className="ef-set-form-actions">
          <Button type="submit" value="test" size="32" variant="secondary" disabled={working}>测试连接</Button>
          <Button type="submit" size="32" variant="primary" loading={working}>保存配置</Button>
        </div>
        {status ? <p className="ef-set-status" role="status">{status}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
      </form>
    </Card>
  );
}
