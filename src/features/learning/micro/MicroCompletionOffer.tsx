import { ArrowRight } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import type { NavigationDecision } from "@/shared/learning/navigation";
import type { MicroCompletionAction, MicroCompletionPrimary } from "./microCompletionContext";
import { useActivityOffer, type ActivityChoice } from "./useActivityOffer";

type CompletionProps = {
  onReturn?():void;
  primary:MicroCompletionPrimary; decision:NavigationDecision|null; choice?:ActivityChoice; courseId?:string; returnTo:string;
};

export function MicroCompletionActions({ actions, loading, error, onRetry, ...offer }: CompletionProps & {
  actions: readonly MicroCompletionAction[];
  loading: boolean;
  error: boolean;
  onRetry(): void;
}) {
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const returnTo = pathname + search + hash;
  const related = actions.filter(action => action.kind !== "next");
  const origin = {
    returnTo,
    returnState: returnTo !== offer.returnTo
      ? state?.returnTo === offer.returnTo ? state : { returnTo: offer.returnTo }
      : undefined
  };
  return <>
    {loading
      ? <button type="button" className="atlas-primary micro-completion-next" disabled>正在读取下一步…<ArrowRight size={17} aria-hidden /></button>
      : <MicroCompletionOffer {...offer} origin={origin} />}
    {(related.length > 0 || error) && <section className="micro-completion-context" aria-label="继续学习与相关内容">
      <h2>继续学习 / 相关内容</h2>
      {related.map(action => <button type="button" key={action.href} className="atlas-secondary micro-completion-related"
        onClick={() => navigate(action.href, { state: origin })}>
        <span>{action.kind === "material" ? "相关资料" : "相关练习"}<strong>{action.title}</strong></span><ArrowRight size={15} aria-hidden />
      </button>)}
      {error && <div className="micro-feedback retry" role="alert">
        下一步暂时无法加载。学习进度已保存。<button type="button" className="atlas-secondary" onClick={onRetry}>重试下一步</button>
      </div>}
    </section>}
  </>;
}

function MicroCompletionOffer({primary,decision,choice,courseId,returnTo,origin,onReturn}:CompletionProps & {
  origin: { returnTo: string; returnState?: {returnTo: string; returnState?: unknown} };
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
    if (!selectingCheck && primary.kind==="next" && decision?.nextAction.resourceKind==="material") {
      navigate(href,{state:origin});
      return;
    }
    if (href === returnTo && !target) {
      if(onReturn)onReturn();
      else navigate(href,{state:origin.returnState?.returnState});
      return;
    }
    navigate(href,{state:{returnTo,microPathId:target,recommendationDecisionId:selected?.decisionId,activityChoice:selected}});
  }
  return <><button type="button" className="atlas-primary micro-completion-next" onClick={()=>void open()}><span>
    {selectingCheck ? <>接着做独立检查：<strong>{check?.title}</strong></> :
      primary.kind==="next" ? <>下一步：<strong>{primary.title}</strong></> : primary.title}
  </span><ArrowRight size={17} aria-hidden="true"/></button>{offer.error && <p role="alert">{offer.error}</p>}</>;
}
