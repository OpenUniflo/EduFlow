import { ArrowRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { NavigationDecision } from "@/shared/learning/navigation";
import type { MicroCompletionPrimary } from "./microCompletionContext";
import { useActivityOffer, type ActivityChoice } from "./useActivityOffer";

export function MicroCompletionOffer({primary,decision,choice,courseId,returnTo}:{
  primary:MicroCompletionPrimary; decision:NavigationDecision|null; choice?:ActivityChoice; courseId?:string; returnTo:string;
}) {
  const navigate=useNavigate();
  const check=choice?.posttest;
  const pathId=primary.kind==="next" && decision?.nextAction.resourceKind==="micro" ? decision.nextAction.resourceId : undefined;
  const selectingCheck=Boolean(check && courseId);
  const activeDecision=selectingCheck ? choice?.decisionId : pathId ? decision?.decisionId : undefined;
  const scope=selectingCheck ? choice?.scope ?? null : null;
  const offer=useActivityOffer(activeDecision,activeDecision?[scope]:[],selectingCheck?"posttest":"next_step");
  async function open(){
    const target=selectingCheck ? check?.pathId : pathId;
    const selected=activeDecision && target ? await offer.select(target,scope,selectingCheck?choice?.eventId:undefined) : undefined;
    if (activeDecision && target && !selected) return;
    const href=selectingCheck && check && courseId
      ? `/learn/micro/${encodeURIComponent(check.nodeId)}?${new URLSearchParams({courseId,pathId:check.pathId})}` : primary.href;
    if (href === returnTo && !target) { navigate(href); return; }
    navigate(href,{state:{returnTo,microPathId:target,recommendationDecisionId:selected?.decisionId,activityChoice:selected}});
  }
  return <><button type="button" className="atlas-primary micro-completion-next" onClick={()=>void open()}><span>
    {selectingCheck ? <>接着做独立检查：<strong>{check?.title}</strong></> :
      primary.kind==="next" ? <>下一步：<strong>{primary.title}</strong></> : primary.title}
  </span><ArrowRight size={17} aria-hidden="true"/></button>{offer.error && <p role="alert">{offer.error}</p>}</>;
}
