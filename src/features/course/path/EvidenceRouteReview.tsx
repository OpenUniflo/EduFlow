import {useState} from "react";
import {apiRequest} from "@/shared/api/apiClient";
import {executionEdgeIds,isNodeScope,type RouteExecutionStep} from "@/shared/learning/routeExecution";
import type {AdoptedStudyPlan,ExecutionRoutePlan,RouteVersion} from "@/shared/learning/routeVersion";
import type {PersonalLearningPlan} from "@/shared/learning/personalLearning";

type Preview={baseVersionId:string;previewState:string;studyPlan:AdoptedStudyPlan;added:string[];removed:string[];plan:ExecutionRoutePlan};
type SavedPlan = {version:number; proved:number; remaining:number};
export function EvidenceRouteReview({goal,adopted}:{goal:PersonalLearningPlan;adopted?:SavedPlan}){
  const [savedPlan,setSavedPlan]=useState<SavedPlan>();
  const currentPlan=savedPlan && savedPlan.version >= (adopted?.version ?? 0) ? savedPlan : adopted;
  const [preview,setPreview]=useState<Preview>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const url="/api/learner?resource=route-plan&courseId="+encodeURIComponent(goal.courseId);
  const title=new Map(goal.steps.map(s=>[s.criterionId,s.title]));
  async function change(adopt:boolean){
    setBusy(true);setMessage("");
    const steps:RouteExecutionStep[]=preview?.plan.execution?.steps ?? [];
    try{
      const intent={includeNodeIds:[],excludeNodeIds:[],fromEvidence:true,scopeMode:"replan"};
      if(adopt && preview){
        const saved=await apiRequest<{activeVersion:RouteVersion}>(url,{method:"POST",body:JSON.stringify({...intent,action:"adopt",
          baseVersionId:preview.baseVersionId,previewState:preview.previewState,selectedEdgeIds:executionEdgeIds(steps),
          actionChoices:steps.map(s=>isNodeScope(s)?{scope:"node",nodeId:s.nodeId,actionId:s.actionId}:{edgeId:s.edgeId,actionId:s.actionId})})});
        setSavedPlan({version:saved.activeVersion.versionNumber,proved:preview.studyPlan.proved.length,remaining:preview.studyPlan.remaining.length});
        setPreview(undefined);setMessage("已采用个人路线 V"+saved.activeVersion.versionNumber+"。");
      }else setPreview(await apiRequest<Preview>(url,{method:"POST",body:JSON.stringify({...intent,action:"preview"})}));
    }catch(e){setPreview(undefined);setMessage(e instanceof Error?e.message:"路线校验失败，请重试。");}
    finally{setBusy(false);}
  }
  return <section className="ef-personal-goal" aria-label="个人路线调整">
    {currentPlan && <p>已采用 V{currentPlan.version} · 采用时已证明 {currentPlan.proved} 项，待学 {currentPlan.remaining} 项。</p>}
    <button type="button" className="ef-ui-btn ef-ui-btn--secondary" disabled={busy} onClick={()=>void change(false)}>按已有证明预览全课路线</button>
    {preview && <><p>全课标准中可免 {preview.studyPlan.proved.length} 项，仍需 {preview.studyPlan.remaining.length} 项。课程图新增 {preview.added.length} 个节点，移出 {preview.removed.length} 个节点。</p>
      <details><summary>核对已证明和待学步骤</summary><ul>{preview.studyPlan.proved.map(s=><li key={s.id}>已证明 · {title.get(s.id)??s.id}</li>)}</ul>
      <ol>{preview.studyPlan.remaining.map(s=><li key={s.criterionId}>{title.get(s.criterionId)??s.criterionId}</li>)}</ol></details>
      {preview.plan.execution && !preview.plan.execution.complete && <p>图结构调整尚缺可执行行动，请在课程能力图中补齐后采用。</p>}
      <button type="button" className="ef-ui-btn ef-ui-btn--secondary" disabled={busy} onClick={()=>{setPreview(undefined);setMessage("已保留原路线。");}}>保留原路线</button>
      <button type="button" className="ef-ui-btn ef-ui-btn--primary" disabled={busy || preview.plan.execution?.complete===false} onClick={()=>void change(true)}>采用这条全课路线</button></>}
    <span role="status">{busy?"正在校验…":message}</span></section>;
}
