import { useEffect, useState } from "react";
import { packageNeeds } from "@/features/workflow/domain/v2/workflowPackage";
import { browserApi } from "./taskReview";
import { stableJson } from "./assessment";
import { readWorkArtifact, type WorkArtifact } from "./workArtifact";
import type { PracticeTask } from "./model";

export async function freezeWork(task:PracticeTask, id:string) {
  const api=browserApi();
  const {document}=await api.taskDefinition(id);
  const pack=await api.packageSource(document,true);
  return readWorkArtifact({version:1,workflowId:id,revision:document.definition.revision,pack},task);
}

export async function verifyPreview(task:PracticeTask,work:WorkArtifact){
  const next=await freezeWork(task,work.workflowId);
  if(stableJson(next)!==stableJson(work)) throw Error("作品已改变，请关闭窗口并重新确认。");
}

export function WorkPreview({task,id,onReady}:{task:PracticeTask;id:string;onReady:(work?:WorkArtifact)=>void}) {
  const [value,set]=useState<WorkArtifact>();
  const [error,fail]=useState("");
  useEffect(()=>{
    let active=true;
    onReady(undefined);
    void freezeWork(task,id).then(work=>{
      if(active){set(work);onReady(work)}
    }).catch(e=>{if(active)fail(e.message)});
    return ()=>{active=false};
  },[id,task,onReady]);
  if(error)return <p role="alert">{error}</p>;
  if(!value)return <p role="status">正在检查作品…</p>;
  const {pack}=value;
  return <section>
    <h3>{pack.root.definition.name} · v{value.revision}</h3>
    <p>{pack.root.definition.nodes.length} 个节点 · {pack.children.length} 个子流程</p>
    <p>教师可以查看流程、脚本、提示词和固定参数，并使用自己的资源试运行。请检查固定内容中是否包含私人信息。</p>
    <p>个人连接、输入文件、调试记录、运行结果和改进建议均不提交。</p>
    {packageNeeds(pack).map(n=><p key={n.key}>{n.kind==="model"?"模型":"工具"} · {n.uses.map(u=>u.node.label).join("、")} {n.uses[0]?.hint?.url}</p>)}
    <details><summary>查看提交的作品定义</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(pack,null,2)}</pre></details>
  </section>;
}
