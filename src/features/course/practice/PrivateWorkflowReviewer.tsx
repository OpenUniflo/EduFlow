import { useEffect, useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import { Button } from "@/shared/ui/Button";
import { ObjectShellSection } from "@/shared/ui/ObjectShell";
import { UserCheck } from "lucide-react";

type ReviewOptions = { selected: string | null; people: { id: string; name: string }[] };

export function PrivateWorkflowReviewer({ attemptId, existingOnly=false }: { attemptId: string; existingOnly?:boolean }) {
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
    if (!options || existingOnly) return;
    setBusy(true);
    try {
      await apiRequest(url, { method: "POST", body: JSON.stringify({ reviewerId }) });
      setOptions({ ...options, selected: reviewerId }); setChoice(reviewerId ?? ""); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "邀请未保存，请重试。"); }
    finally { setBusy(false); }
  }
  if(existingOnly){
    if(!options?.selected)return null;
    return <ObjectShellSection icon={<UserCheck size={15}/>} title="已有评审邀请">
      <p>已邀请 {options.people.find(person=>person.id===options.selected)?.name || "教师"} · 仅限本次提交</p>
    </ObjectShellSection>;
  }
  return <ObjectShellSection icon={<UserCheck size={15} />} title="本次作品评审">
    <p>你可以邀请一位教师查看本次提交内容和任务要求。邀请只对这次提交生效。</p>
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

export function SubmissionAttachments({ count }: { count: number }) {
  return count > 0 ? <div><dt>附件</dt><dd>{count} 份原始文件</dd></div> : null;
}
