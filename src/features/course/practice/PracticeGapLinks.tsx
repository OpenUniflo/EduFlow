import {Link,useLocation} from "react-router-dom";
import {applicationServices} from "@/app/services/applicationServices";
import type {PracticeGap} from "@/shared/learning/assignmentEligibility";
import {directoryPointPath} from "@/shared/learning/courseLocations";
import {createMicroLearningNavigation} from "@/shared/learning/microNavigation";
import type {PracticeDelivery} from "../classroom/model";
import {pendingLearnPath} from "../requiredMicro";

type Scope={deliveryId:string}|{courseId:string;edition:string};

/** A missing knowledge fact may have a public Learn path outside this
 * edition. A course requirement always stays with the original grant. */
function destination(point:PracticeGap,scope:Scope,returnTo:string) {
  const repository=applicationServices.microLearningRepository;
  const courseId="courseId" in scope?scope.courseId:undefined;
  const path=point.kind==="micro" && courseId ? pendingLearnPath(repository,courseId,point.id)
    : point.kind==="knowledge" ? repository.listPathsForKnowledge(point.id,{mode:"learn"}).find(item=>
      item.scope==="global" && !item.courseId && !item.classEdition && item.required && item.status==="published" &&
      item.units.some(unit=>unit.required && unit.steps.length) && !item.units.some(unit=>unit.required && !unit.steps.length))
    : undefined;
  if(path) {
    const standalone=point.kind==="knowledge";
    const {to}=createMicroLearningNavigation(point.id,{standalone,courseId:standalone?undefined:courseId,
      pathId:path.id,revision:path.revision,returnTo});
    return {to,label:standalone?"去课外学习":"去做必学小练习"};
  }
  const to="deliveryId" in scope ? directoryPointPath("/classwork/"+encodeURIComponent(scope.deliveryId)+"/course",point.id)
    : directoryPointPath("/courses/"+encodeURIComponent(scope.courseId),point.id,undefined,scope.edition);
  return {to,label:point.kind==="prerequisite"?"查看前置条件":"查看学习点"};
}

export function PracticeGapLinks({points,scope}:{points:readonly PracticeGap[];scope:Scope}) {
  const location=useLocation();
  const state={returnTo:location.pathname+location.search+location.hash,returnState:location.state};
  return <div className="ef-practice-eligibility-actions">{points.map(point=>{
    const {to,label}=destination(point,scope,state.returnTo);
    return <Link key={point.id} className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32" to={to} state={state}>
      {label}「{point.title}」
    </Link>;
  })}</div>;
}

export function PracticeBlock({delivery,className,back}:{delivery:PracticeDelivery;className?:string;back?:React.MouseEventHandler<HTMLButtonElement>}) {
  if(!delivery.blocked)return null;
  return <div role="status" className={className}>
    <p>{delivery.blocked}</p>
    {!delivery.missingPoints?.length && back && <button type="button" onClick={back}
      className="ef-ui-btn ef-ui-btn--secondary ef-ui-btn--32">返回课程查看学习要求</button>}
    {!!delivery.missingPoints?.length && <PracticeGapLinks points={delivery.missingPoints} scope={{deliveryId:delivery.id}}/>}
  </div>;
}
