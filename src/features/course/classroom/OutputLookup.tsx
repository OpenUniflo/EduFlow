import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { ModalDialog } from "@/shared/ui/ModalDialog";
import type { OutputConnection } from "../learningPoints/outputConnections";
import type { OutputContract } from "../learningPoints/outputContract";
import type { OutputVersion } from "../learningPoints/outputSnapshot";
import { classRequest } from "./client";
import type { ClassCourseMap } from "./courseMap";
import type { PracticeDelivery } from "./model";
import { outputParams } from "./usePracticeInputs";

type OutputTask = {id:string; outputContract?:OutputContract};
type Props = {
  map: ClassCourseMap;
  inspect(id:string):void;
  links?: readonly OutputConnection[];
  declarations?: readonly OutputTask[];
  deliveries?: ReadonlyMap<string,{deliveryId:string}>;
  preview?: boolean;
};
type Item = {name:string; versions?:number[]};
type Result = {items: Item[]; unavailable?:boolean};

// Read only when explicitly requested. A list of task-level uses never identifies
// a particular saved version. Opening this index must not start an assignment.
async function readOutputs(id:string, task:string):Promise<Result> {
  const d=await classRequest<PracticeDelivery>("delivery",{id});
  if (d.id !== id || d.task.id !== task || d.blocked) return {items:[],unavailable:true};
  const outputs = d.task.outputContract?.outputs;
  if (!outputs?.length) return {items:[]};
  const response=await classRequest<{outputs:OutputVersion[]}>("outputs",outputParams(id,d.releaseId));
  return {items:outputs.map(o=>({
    name:o.name,
    versions:response.outputs.filter(v=>v.delivery_id===id && v.task_id===task && v.output_id===o.id)
      .map(v=>v.version).sort((a,b)=>b-a)
  }))};
}

export function OutputLookup(props:Props) {
  const [open,toggle]=useState(false);
  return <>
    <Button size="32" variant="ghost" icon={<Search size={14} aria-hidden/>} onClick={()=>toggle(true)}>查找成果</Button>
    {open && <OutputList {...props} close={()=>toggle(false)}/>}
  </>;
}

function OutputList({map,inspect,links,declarations,deliveries,preview,close}:Props & {close():void}) {
  const [query,search]=useState("");
  const [results,update]=useState<ReadonlyMap<string,Result>>(new Map());
  const [retry,reload]=useState(0);
  const queueKey=JSON.stringify([...deliveries??[]].map(([task,d])=>[task,d.deliveryId]));
  useEffect(()=>{
    let live=true;
    const pending=JSON.parse(queueKey) as [string,string][];
    update(new Map());
    async function worker(){
      while(live && pending.length){
        const [task,id]=pending.shift()!;
        const result=await readOutputs(id,task).catch(()=>({items:[],unavailable:true}));
        if (live) update(previous=>new Map(previous).set(task,result));
      }
    }
    for(let i=0;i<3;i++)void worker();
    return ()=>{live=false;};
  },[queueKey,retry]);
  const points=map.chapters.flatMap(c=>c.nodes);
  const names=new Map(points.flatMap(n=>n.tasks.map(t=>[t.id,t.title] as const)));
  const rows=points.flatMap(point=>point.tasks.flatMap(task=>{
    const result=results.get(task.id);
    const missing=deliveries?.has(task.id) && !result;
    const outputs:Item[]=result?.items ?? declarations?.find(a=>a.id===task.id)?.outputContract?.outputs ?? [];
    const targets=links?.filter(l=>l.sourceTask===task.id).map(l=>names.get(l.targetTask)).filter(Boolean);
    return (outputs.length ? outputs : [{name:task.title} as Item]).map((item,index)=>{
      const status=missing ? "正在读取…" : result?.unavailable ? "当前不可读取"
        : !outputs.length ? "未配置可见成果" : preview ? "预设 · 仅供预览"
        : !item.versions ? "预期成果 · 在实践中查看版本"
        : !item.versions.length ? "尚未产出" : "已保存 "+item.versions.map(n=>"v"+n).join("、");
      return {point,task,index,item,status,targets};
    });
  })).filter(({item,task,point})=>[item.name,task.title,point.title].some(name=>name.toLowerCase().includes(query.trim().toLowerCase())));
  const loading=deliveries && results.size<deliveries.size;
  return <ModalDialog className="cw-output-lookup" aria-label="查找成果" onDismiss={close}>
    <header className="ef-create-heading"><h2>查找成果</h2>
      <Button className="ef-create-close" size="32" variant="ghost" aria-label="关闭查找成果" onClick={close}><X size={18}/></Button>
    </header>
    <input autoFocus type="search" aria-label="搜索成果、任务或学习点" placeholder="搜索成果、任务或学习点" value={query} onChange={e=>search(e.target.value)}/>
    <p role="status">{loading ? "正在核对成果版本…" : rows.length ? "选择一项，在课程树中定位学习点。" : "没有匹配的成果或任务。"}</p>
    {[...results.values()].some(r=>r.unavailable) && <Button size="32" onClick={()=>reload(n=>n+1)}>重新读取</Button>}
    <div>{rows.map(({item,task,point,status,index,targets})=>
      <button key={JSON.stringify([point.id,task.id,index])} type="button" onClick={()=>{close();inspect(point.id);}}>
        <strong>{item.name}</strong><small>{point.title} · {task.title}</small>
        <span>{status}</span>
        {!preview && (targets?.length ? <small>此任务的成果用于 {targets.join("、")}</small>
          : links && !!item.versions?.length && <small>此任务尚无实际引用</small>)}
      </button>)}</div>
  </ModalDialog>;
}
