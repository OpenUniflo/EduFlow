import {useEffect,useRef,useState} from "react";
import {Search,Undo2} from "lucide-react";
import type {DiscoveredBrowserTool as Tool} from "./browserTools";

export function permission(t:Tool) {
  return t.destructive ? "可能写入" : t.readOnly ? "声明只读" :
    "unknownPermission" in t && t.unknownPermission ? "权限未知" : "可能写入";
}
export function batchTools(selected:string[], scope:string[], enable:boolean) {
 const next=new Set(selected);
 for(const name of scope) if(enable) next.add(name);else next.delete(name);
 return [...next];
}
export function McpPermissions({tools,selected,change,locked,busy,operation}:{
 tools:Tool[];selected:string[];change:(ids:string[])=>void;locked:boolean;busy:boolean;operation?:string;
}){
 const [initial]=useState(selected);
 const [last,undo]=useState<string[]>();
 const [query,search]=useState("");
 const [filter,choose]=useState("");
 const [only,toggle]=useState(false);
 const [page,go]=useState(0);
 const names=new Set(selected);
 const term=query.trim().toLowerCase();
 const filtered=Boolean(term||filter||only);
 const matches=tools.filter(t=>operation?t.externalName===operation:(!only||names.has(t.externalName))&&(!filter||permission(t)===filter)&&
   [t.name,t.externalName].some(s=>s.toLowerCase().includes(term)));
 const scope=matches.map(t=>t.externalName);
 const count=scope.filter(n=>names.has(n)).length;
 const pages=Math.ceil(scope.length/8);
 const current=Math.max(0,Math.min(page,pages-1));
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(list.current) list.current.scrollTop=0},[current,term,filter,only]);
 const restricted=locked||!!operation;
 const edit=(ids:string[])=>{undo(selected);change(ids)};
 const clear=()=>{search("");choose("");toggle(false);go(0)};
 const writes=tools.filter(t=>names.has(t.externalName)&&permission(t)==="可能写入").length;
 const unknown=tools.filter(t=>names.has(t.externalName)&&permission(t)==="权限未知").length;
 return <fieldset className="wf-permissions" disabled={busy}>
 <legend>工具权限</legend>
 <div className="wf-perm-line"><strong aria-live="polite">{operation ? "本步骤已选 "+count+" 项 · 服务共 "+tools.length+" 项" : "已选 "+selected.length+" / "+tools.length}</strong>
 {!restricted&&<label className="ef-browser-tool-choice"><input type="checkbox" checked={only} onChange={e=>{toggle(e.target.checked);go(0)}}/>只看已选</label>}</div>
 {operation&&!tools.some(t=>t.externalName===operation)&&<p role="alert">此连接未提供 {operation}，请核对服务地址。</p>}
 {!restricted&&<>
 <div className="wf-perm-query">
 <div className="wf-catalog-search"><Search size={16} aria-hidden/><input type="search" aria-label="搜索工具" placeholder="搜索工具名称或操作名" value={query} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} onChange={e=>{search(e.target.value);go(0)}}/></div>
 <select aria-label="工具权限筛选" value={filter} onChange={e=>{choose(e.target.value);go(0)}}><option value="">全部权限</option>{["声明只读","可能写入","权限未知"].map(k=><option key={k}>{k}</option>)}</select>
 </div>
 <div className="wf-perm-line wf-perm-actions">
 <button type="button" disabled={count===scope.length} onClick={()=>edit(batchTools(selected,scope,true))}>{filtered?"全选匹配项":"全选"}</button>
 <button type="button" disabled={!count} onClick={()=>edit(batchTools(selected,scope,false))}>{filtered?"取消选中匹配项":"取消全选"}</button>
 {last&&<button type="button" onClick={()=>{change(last);undo(undefined)}}><Undo2 size={14}/>撤销</button>}
 <button type="button" disabled={initial.length===selected.length&&initial.every(n=>names.has(n))} onClick={()=>{clear();edit(initial)}}>重置选择</button>
 <small>{filtered?"匹配 "+scope.length+" 项，已选 "+count+" 项":"全部工具 · 跨页生效"}</small>
 </div></>}
 <div ref={list} className="wf-perm-list">
 {matches.slice(current*8,current*8+8).map(t=><label key={t.externalName} className="ef-browser-tool-choice">
 <input type="checkbox" disabled={locked||!!operation&&t.externalName!==operation} checked={names.has(t.externalName)} onChange={e=>edit(batchTools(selected,[t.externalName],e.target.checked))}/>
 <span>{operation===t.externalName&&<b>本步骤需要 · </b>}{t.name}</span>
 <code>{t.name!==t.externalName?t.externalName:""}</code>
 <small data-risk={permission(t)!=="声明只读"}>{permission(t)}</small></label>)}
 {!restricted&&!scope.length&&<div className="wf-perm-line">没有匹配的工具<button type="button" onClick={clear}>查看全部工具</button></div>}
 </div>
 {pages>1&&<div className="wf-perm-line"><button type="button" disabled={current===0} onClick={()=>go(current-1)}>上一页</button><span>{current+1} / {pages}</span><button type="button" disabled={current+1>=pages} onClick={()=>go(current+1)}>下一页</button></div>}
 <p role="status">{selected.length? "可能写入 "+writes+" 项 · 权限未知 "+unknown+" 项" : "至少选择 1 项才能保存。已保存的连接保持不变。"}</p>
 </fieldset>
}
