import {verifyCaseHistory} from "../practice/verifyCaseHistory";
import {SubmittedCases} from "../practice/SubmittedCases";
import { useEffect, useState, useRef } from "react";
import { packageNeeds } from "@/features/workflow/domain/v2/workflowPackage";
import { browserApi } from "./taskReview";
import { assertPreviewUnchanged } from "../practice/practiceCommand";
import {caseDeclarations, readWorkArtifact, type WorkArtifact } from "./workArtifact";
import type { PracticeTask, PracticeRun } from "./model";

type Selection={owner:string;deliveryId:string;runs:readonly PracticeRun[];inputs:Record<string,string>;releaseId:string};
export async function freezeWork(task:PracticeTask, id:string,selection?:Selection) {
  const api=browserApi();
  if(selection && selection.owner!==await api.currentOwner())throw Error("账号已切换，请重新选择作品。");
  const {document,references}=await api.taskDefinition(id);
  const pack=await api.packageSource(document,true,selection && task.submissionMode==="definition"?"pinned":"component");
  if(selection && selection.owner!==await api.currentOwner())throw Error("账号已切换，请重新选择作品。");
  const work={version:1,workflowId:id,revision:document.definition.revision,pack};
  const rows=selection && caseDeclarations(task,work,selection.runs,selection.inputs,selection.releaseId);
  if(!selection)return readWorkArtifact(work,task,"output");
  const artifact=readWorkArtifact(rows ? {...work,caseResults:rows} : work,task);
  if(rows){
    const selected=rows.map(proof=>selection.runs.find(row=>row.runId===proof.runId)!);
    await verifyCaseHistory(api,task,{deliveryId:selection.deliveryId,releaseId:selection.releaseId,
      outputInputs:selection.inputs},{definition:document.definition,references},selected);
  }
  return artifact;
}

export async function verifyPreview(task:PracticeTask,work:WorkArtifact,selection:Selection){
  const next=await freezeWork(task,work.workflowId,selection);
  assertPreviewUnchanged(work,next);
}

export function WorkPreview({task,id,onReady,selection}:{selection:Selection;task:PracticeTask;id:string;onReady:(work?:WorkArtifact)=>void}) {
  const initial=useRef(selection);
  const [value,set]=useState<WorkArtifact>();
  const [error,fail]=useState("");
  useEffect(()=>{
    let active=true;
    onReady(undefined);
    void freezeWork(task,id,initial.current).then(work=>{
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
    {task.submissionMode==="definition" && pack.children.map(({definition:d})=>
      <details key={JSON.stringify([d.workflowId,d.revision])}>
        <summary>{d.name} · v{d.revision}</summary><pre>{JSON.stringify(d,null,2)}</pre>
      </details>)}
    <p>教师可以查看流程、脚本、提示词和固定参数，并使用自己的资源试运行。请检查固定内容中是否包含私人信息。</p>
    <SubmittedCases rows={value.caseResults}/>
    <p>个人连接、输入文件、调试记录、运行结果和改进建议均不提交。</p>
    {packageNeeds(pack).map(n=><p key={n.key}>{n.kind==="model"?"模型":"工具"} · {n.uses.map(u=>u.node.label).join("、")} {n.uses[0]?.hint?.url}</p>)}
    <details><summary>查看提交的作品定义</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(pack,null,2)}</pre></details>
  </section>;
}
