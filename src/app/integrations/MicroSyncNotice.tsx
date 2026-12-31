import {observeClasswork} from "@/features/course/classroom/client";
import {useEffect,useState} from "react";
import {acknowledgeMicroHistory,microOutboxChanged,microSyncStatus,observeMicroSync,replayMicro} from "@/features/learning/micro/microOutbox";
import {applicationServices,refreshLearnerState} from "@/app/services/applicationServices";

export function MicroSyncNotice({owner}:{owner:string}) {
  const [status,setStatus]=useState<Awaited<ReturnType<typeof microSyncStatus>>>();
  const [tick,retry]=useState(0);
  const [busy,setBusy]=useState(false);
  const [refreshFailed,setRefreshFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    const stop=observeClasswork(()=>{
      void applicationServices.microLearningRepository.refreshIssued?.(owner).catch(()=>{
        if(active)setRefreshFailed(true);
      });
    });
    return ()=>{active=false; stop();};
  },[owner]);
  useEffect(()=>{
    let active=true,running=false,again=false;
    let latest:string|undefined,initialized=false;
    const inspect=async()=>{
      const next=await microSyncStatus(owner);
      if(active)setStatus(next);
      return next;
    };
    const sync=async()=>{
      if(!active)return;
      if(running){again=true;return;}
      running=true;
      setBusy(true);
      try{
        const before=await inspect();
        if(!initialized){latest=before.latest; initialized=true;}
        if(!active || !navigator.onLine)return;
        const count=await replayMicro(owner,()=>active);
        if(!active)return;
        const after=await inspect();
        if(!active)return;
        if(count || refreshFailed || latest!==after.latest){
          await Promise.all([applicationServices.microLearningRepository.hydrate(owner),refreshLearnerState(owner)]);
          if(active)setRefreshFailed(false);
        }
        latest=after.latest;
      }catch{
        if(active)setRefreshFailed(true);
      }finally{
        running=false;
        if(active)setBusy(false);
        if(again && active){again=false;void sync();}
      }
    };
    const queued=()=>{void inspect().catch(()=>{});};
    const stop=observeMicroSync(owner,sync);
    void sync();
    window.addEventListener("online",sync);
    window.addEventListener("focus",sync);
    window.addEventListener(microOutboxChanged,queued);
    return ()=>{
      active=false;
      stop();
      window.removeEventListener("online",sync);
      window.removeEventListener("focus",sync);
      window.removeEventListener(microOutboxChanged,queued);
    };
  },[owner,tick,refreshFailed]);
  const reasons=new Set(status?.unseen);
  if(!status?.pending && !status?.unverified && !reasons.size && !refreshFailed)return null;
  return <aside className="ef-sync-notice ef-ui-glass ef-ui-glass--regular ef-ui-glass--r-16"
    style={{position:"fixed",zIndex:80,
      display:"flex",flexWrap:"wrap",alignItems:"center",gap:"var(--sp-8)",padding:"var(--sp-12)"}}
    role="status">
    {status?.pending ? <span>{status.pending} 条小练习记录待同步。确认前不计入进度。</span>:null}
    {status?.unverified && <span>旧学习记录的来源待核对，已留在本机，未自动发送。</span>}
    {refreshFailed && <span>暂时无法核对本机记录，请检查浏览器存储和网络。</span>}
    {reasons.size>0 && <span>{status?.unseen.length} 条记录仅保留在本机，未计入进度。
      {reasons.has("revision") && "学习内容或路线已更新，请重新打开。"}
      {reasons.has("access") && "当前无权访问原活动。"}
      {reasons.has("invalid") && "提交信息无法核验。"}
    </span>}
    {(status?.pending || refreshFailed) ? <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32"
      disabled={busy} onClick={()=>{
        // Refresh the mounted class reads as well. This never replays a submission.
        window.dispatchEvent(new Event("classwork-change"));
        retry(n=>n+1);
      }}>{busy?"正在同步…":"重新同步"}</button>:null}
    {(reasons.size>0 || status?.unverified) && <button type="button" className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32"
      onClick={()=>void acknowledgeMicroHistory(owner).then(()=>retry(n=>n+1)).catch(()=>setRefreshFailed(true))}>知道了</button>}
  </aside>;
}
