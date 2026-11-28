import { useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";
type Status={enabled:boolean;expiresAt?:string};
export function LearningDataConsent() {
  const [consent,setConsent]=useState<Status>();
  const [busy,setBusy]=useState(false);
  const [failure,setFailure]=useState(false);
  async function update(grant?:boolean) {
    if(busy) return;
    setBusy(true);setFailure(false);
    try {
      const state = grant===undefined ? await apiRequest<Status>("/api/learning?view=research-consent") :
        await apiRequest<Status>("/api/learning",{method:"POST",body:JSON.stringify({action:"research-consent",grant})});
      setConsent(state);
    } catch {setFailure(true);}
    finally {setBusy(false);}
  }
  return <details onToggle={e=>{if(e.currentTarget.open&&!consent&&!busy) void update();}}>
    <summary>学习数据研究授权</summary>
    <p>授权后，EduFlow 可在未来 90 天导出你自授权日前 90 天起的学习记录，用于研究课程推荐。导出含推荐、选择、练习过程、运行和评价版本，使用研究编号，省略聊天、作品正文和原始答案。你可以随时撤回，停止后续导出。</p>
    {consent && <><p role="status">{consent.enabled?"已授权至 "+new Date(consent.expiresAt!).toLocaleDateString():"尚未授权"}</p>
      <button type="button" disabled={busy} onClick={()=>void update(!consent.enabled)}>{consent.enabled?"撤回研究授权":"授权用于推荐研究"}</button></>}
    {busy && <p role="status">正在读取或保存…</p>}
    {failure && <p role="alert">授权状态未确认。<button type="button" onClick={()=>void update()}>重新读取</button></p>}
  </details>;
}
