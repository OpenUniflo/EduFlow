import { useEffect, useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import { Button } from "@/shared/ui/Button";
import { ObjectShellSection } from "@/shared/ui/ObjectShell";
import { UserCheck } from "lucide-react";

type ReviewOptions = { selected: string | null; people: { id: string; name: string }[] };

export function PrivateWorkflowReviewer({ attemptId }: { attemptId: string }) {
  const url = "/api/learning?view=private-workflow-review&attemptId=" + encodeURIComponent(attemptId);
  const [options, setOptions] = useState<ReviewOptions>();
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    apiRequest<ReviewOptions>(url).then(data => {
      if (active) { setOptions(data); setChoice(data.selected ?? ""); setError(""); }
    }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [url, reload]);
  async function save(reviewerId: string | null) {
    if (!options) return;
    setBusy(true);
    try {
      await apiRequest(url, { method: "POST", body: JSON.stringify({ reviewerId }) });
      setOptions({ ...options, selected: reviewerId }); setChoice(reviewerId ?? ""); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "邀请未保存，请重试。"); }
    finally { setBusy(false); }
  }
  return <ObjectShellSection icon={<UserCheck size={15} />} title="本次作品评审">
    <p>由你选择谁可以查看这次冻结的工作流、运行输出和量规，并逐项评价。</p>
    {options && <><label>本次作品评审者 <select value={choice} disabled={busy} onChange={e => setChoice(e.target.value)}>
      <option value="">请选择评审者</option>{options.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <div className="ef-practice-result-actions">
      <Button variant="primary" size="32" disabled={busy || !choice || options.selected === choice} onClick={() => void save(choice)}>邀请评审</Button>
      {options.selected && <Button variant="secondary" size="32" disabled={busy} onClick={() => void save(null)}>撤销邀请</Button>}
    </div><p role="status">{options.selected ? "已邀请 " + options.people.find(p => p.id === options.selected)?.name : options.people.length ? "尚未邀请评审者。" : "当前没有可邀请的评审者。"}</p></>}
    {error && <p role="alert">{error} <button onClick={() => setReload(n => n + 1)}>重新加载</button></p>}
  </ObjectShellSection>;
}
