import {useState} from "react";
import {Link} from "react-router-dom";
import type {ClassTextDraft,ClassTextGrant,CourseAuthoringDraftRepository} from "./CourseAuthoringDraftRepository";

export type ClassTextScope={
  draft:ClassTextDraft;grant:ClassTextGrant;revision:number;editable:boolean;
};

// Render only the projection explicitly approved for this grant. No original
// course runtime, private resources or publication controls are loaded.
export function ClassTextEditor({courseId,scope,store}:{
  courseId:string;scope:ClassTextScope;store:CourseAuthoringDraftRepository;
}){
  const [points,update]=useState(scope.draft.points);
  const [revision,advance]=useState(scope.revision);
  const [pending,setPending]=useState(new Map<string,string>());
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState("");
  async function save(id:string){
    const body=pending.get(id);
    if(busy || !scope.editable || body===undefined)return;
    setBusy(true);fail("");
    try{
      const saved=await store.saveDraftText(courseId,{
        expectedRevision:revision,maintenance:{id:scope.grant.id,point:id,body},
      });
      advance(saved.revision);
      update(all=>all.map(p=>p.id===id?{...p,body}:p));
      setPending(old=>{const next=new Map(old);next.delete(id);return next;});
    }catch(reason){
      fail(reason instanceof TypeError?"未收到保存结果，请先核对课程修订。":reason instanceof Error?reason.message:"保存失败，请重试。");
    }finally{setBusy(false);}
  }
  return <main className="cw-page">
    <Link to="/teaching">返回教学管理</Link>
    <h1>{scope.draft.title}</h1>
    <p role="status">临时维护 · {scope.editable?"可修改课内文字":"只读"} · 草稿第 {revision} 版</p>
    <p>许可截止于 <time dateTime={scope.grant.expiresAt}>{new Date(scope.grant.expiresAt).toLocaleString("zh-CN")}</time>。仅显示获准的学习点。</p>
    {error && <p role="alert">{error}</p>}
    {points.map(p=><section key={p.id} className="cw-card">
      <h2>{p.title}</h2>
      {scope.editable?<form className="cw-form" onSubmit={event=>{event.preventDefault();void save(p.id);}}>
        <label>学习内容<textarea rows={7} maxLength={50000} disabled={busy} value={pending.get(p.id)??p.body}
          onChange={event=>setPending(new Map(pending).set(p.id,event.target.value))}/></label>
        <footer><button className="cw-primary" disabled={busy || !pending.has(p.id) || pending.get(p.id)===p.body}>保存学习内容</button></footer>
      </form>:<p style={{whiteSpace:"pre-wrap"}}>{p.body || "尚未填写学习内容"}</p>}
    </section>)}
  </main>;
}
