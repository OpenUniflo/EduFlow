import { useEffect, useState } from "react";
import { Plus, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/features/auth/AuthContext";
import { readBrowserModelEnvironment, streamBrowserModel } from "@/shared/browser/modelClient";
import { legacyBrowserModelRef, providerKey, saveModelProvider, setDefaultModelProvider, type BrowserModelBinding } from "@/shared/browser/modelProviderStore";

type Environment = Awaited<ReturnType<typeof readBrowserModelEnvironment>>;
type Draft = { ref?: string; name: string; endpoint: string; models: string; key: string; rememberKey: boolean; clearKey: boolean };
const empty: Draft = { name: "", endpoint: "", models: "", key: "", rememberKey: false, clearKey: false };

function message(error: unknown) {
  return error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
    ? error.message : "操作未完成，请检查配置、凭据和网络。";
}

export function BrowserModelProviders({ onChanged, onClose, guided,onAdded }: { onAdded?:(ref:string,models:string[])=>void;guided?: boolean; onChanged: () => void; onClose: () => void }) {
  const { session } = useAuth();
  const account = session?.userId ?? "";
  const [library, setLibrary] = useState<Environment>();
  const [makeDefault,defaultForAccount]=useState(false);
  const [draft, setDraft] = useState<Draft|undefined>(guided||onAdded?empty:undefined);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    if (account) void readBrowserModelEnvironment(account).then(value => {
      if (mounted) setLibrary(value);
    }).catch(cause => { if (mounted) setError(message(cause)); });
    return () => { mounted = false; };
  }, [account]);

  function edit(value: Draft) {
    setDraft(value); setError(""); setStatus("");
  }

  function patch(value: Partial<Draft>) {
    setDraft(current => current && { ...current, ...value });
    setError(""); setStatus("");
  }

  async function manage(action: () => Promise<string>) {
    if (busy || !account) return;
    setBusy(true); setError(""); setStatus("");
    try { setStatus(await action()); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function refresh() {
    setLibrary(await readBrowserModelEnvironment(account));
    onChanged();
  }

  function setDefault(value?: BrowserModelBinding) {
    void manage(async () => {
      await setDefaultModelProvider(account, value);
      await refresh();
      return "默认模型已更新。";
    });
  }

  function save() {
    if (!draft) return;
    void manage(async () => {
      const saved=await saveModelProvider(account, { ...draft, models: draft.models.split(/[\n,，]+/) });
      if(guided&&makeDefault&&!draft.ref){
        const provider=saved.providers[saved.providers.length-1];
        await setDefaultModelProvider(account,{providerRef:provider.ref,modelRef:provider.models[0]});
      }
      setDraft(undefined);
      await refresh();
      if(!draft.ref&&onAdded){
        const provider=saved.providers[saved.providers.length-1];
        onAdded(provider.ref,provider.models);
      }
      return "供应商已保存。";
    });
  }

  function check(ref: string, model: string) {
    void manage(async () => {
      const item = library?.providers.find(provider => provider.ref === ref);
      if (!item?.modelRefs.includes(model)) throw new Error("模型已停用，请重新选择。");
      const managed = library?.localProviders.find(provider => provider.ref === ref);
      const configuration = managed
        ? { endpoint: managed.endpoint, model, key: providerKey(account, managed) } : library?.legacy;
      if (!configuration) throw new Error("此模型的连接配置不可用，请重新选择。");
      const result = await streamBrowserModel({
        configuration, messages: [{ role: "user", content: "Reply with OK." }],
        maxOutputTokens: 24, signal: AbortSignal.timeout(25_000),
      });
      return result.totalTokens === undefined ? `${model} 测试成功。` : `${model} 测试成功 · ${result.totalTokens} Token。`;
    });
  }

  return <section className="ef-browser-tools" aria-label="当前 AI 模型">
    {!guided&&<div className="wf-resource-center-toolbar">
      <div><h3>模型供应商</h3><p>节点可以分别选择供应商和模型。助手与个人评价使用默认模型。</p></div>
      <button className="primary wf-browser-resource-action" type="button" disabled={busy} onClick={() => edit(empty)}><Plus size={15} aria-hidden="true"/>添加供应商</button>
    </div>}
    {error ? <p className="wf-resource-feedback is-error" role="alert">{error}</p> : null}
    {status ? <p className="wf-resource-feedback" role="status">{status}</p> : null}
    {draft ? <form className="ef-browser-tool-form" aria-label="供应商配置" onSubmit={event => { event.preventDefault(); save(); }}>
      <label>供应商名称<input required maxLength={100} value={draft.name} onChange={event => patch({ name: event.target.value })}/></label>
      <label>模型 API 地址<input type="url" required placeholder="https://…" value={draft.endpoint} onChange={event => patch({ endpoint: event.target.value })}/></label>
      <label>启用模型（每行一个）<textarea required rows={4} value={draft.models} onChange={event => patch({ models: event.target.value })}/></label>
      <label>API Key<input type="password" autoComplete="off" value={draft.key} placeholder={draft.ref ? "留空沿用同一地址的现有凭据" : "无需鉴权的端点可留空"} onChange={event => patch({ key: event.target.value, clearKey: false })}/></label>
      <label className="ef-browser-tool-choice"><input type="checkbox" checked={draft.rememberKey} onChange={event => patch({ rememberKey: event.target.checked })}/>在此浏览器记住 API Key</label>
      {guided&&!draft.ref&&<label className="ef-browser-tool-choice"><input type="checkbox" checked={makeDefault} onChange={event=>defaultForAccount(event.target.checked)}/>将第一个模型设为本机默认，用于任务评价等功能</label>}
      {draft.ref ? <label className="ef-browser-tool-choice"><input type="checkbox" checked={draft.clearKey} onChange={event => patch({ clearKey: event.target.checked, key: "" })}/>移除之前保存的 API Key</label> : null}
      <div className="ef-browser-tools-actions"><button className="primary" type="submit" disabled={busy}>保存供应商</button>{!guided&&<button type="button" disabled={busy} onClick={() => setDraft(undefined)}>取消</button>}</div>
    </form> : null}
    {!library && !error ? <p className="wf-resource-loading" role="status">正在读取模型配置…</p> : null}
    {!guided&&library?.providers.map(provider => <article key={provider.ref} className="wf-resource-center-row">
      <span className="wf-resource-center-icon is-model" aria-hidden="true"><Sparkles size={17}/></span>
      <div className="wf-resource-center-copy">
        <strong>{provider.name}</strong>
        <div className="wf-resource-center-sub">{provider.modelRefs.length} 个模型 · 浏览器直连</div>
      </div>
      <div className="wf-resource-center-actions">
        {provider.ref === legacyBrowserModelRef
          ? <Link className="wf-browser-resource-link" to="/settings#browser-model-settings" onClick={onClose}>管理模型</Link>
          : <button type="button" disabled={busy} onClick={() => {
            const item = library.localProviders.find(entry => entry.ref === provider.ref);
            if (item) edit({ ...empty, ref: item.ref, name: item.name, endpoint: item.endpoint, models: item.models.join("\n"), rememberKey: Boolean(item.rememberedKey) });
          }}>配置</button>}
      </div>
      <ul className="wf-browser-model-list">
        {provider.modelRefs.map(model => {
          const active = library.defaultBinding?.providerRef === provider.ref && library.defaultBinding.modelRef === model;
          return <li key={model}><span>{model}{active ? <span className="wf-resource-badge">默认</span> : null}</span>
            <div className="ef-browser-tools-actions">
              <button type="button" disabled={busy} onClick={() => check(provider.ref, model)}>测试</button>
              {!active ? <button type="button" disabled={busy} onClick={() => setDefault(provider.ref === legacyBrowserModelRef ? undefined : { providerRef: provider.ref, modelRef: model })}>设为默认</button> : null}
            </div>
          </li>;
        })}
      </ul>
    </article>)}
    {!guided && library && !library.legacy ? <div className="wf-resource-center-empty">
      <p>{library.providers.length ? "本机或云端模型副本尚未配置" : "还没有配置模型"}</p>
      <p>可在这里添加供应商，也可以继续管理本机和云端的模型配置。</p>
      <Link className="wf-browser-resource-link" to="/settings#browser-model-settings" onClick={onClose}>配置模型</Link>
    </div> : null}
  </section>;
}
