import type {RunBinding} from "../learningPoints/runBinding";
import {practiceLifecycle,practiceConflict} from "@/shared/learning/practiceLifecycle";
import {submitPractice} from "../practice/practiceCommand";
import {projectedDelivery} from "../practice/resultContract";
import {selectedSubmission} from "../practice/resultDelivery";
import type { WorkArtifact } from "./workArtifact";
import {definitionConfirmation} from "../practice/definitionDelivery";
import {classRequest} from "./client";
import type {PracticeDelivery} from "./model";

type DeliveryState=Pick<PracticeDelivery,"started"|"blocked">&Partial<Pick<PracticeDelivery,"latest">>;
export function deliveryActions(d:DeliveryState) {
  return practiceLifecycle(d.latest?.status??(d.started?"started":"not_started"),d.blocked);
}
export function startDelivery(d:DeliveryState & Pick<PracticeDelivery,"id"|"releaseId">) {
  if(!deliveryActions(d).canStart)throw Error(d.blocked??practiceConflict.submitted);
  return classRequest("start",{id:d.id},{releaseId:d.releaseId});
}
export function submitDelivery(owner:string,d:PracticeDelivery,artifact:unknown,inputs:Record<string,string>,run?:RunBinding|RunBinding[]) {
  if(!deliveryActions(d).canStart)throw Error(d.blocked??practiceConflict.submitted);
  return projectedDelivery(d.task.submissionMode)
    ? selectedSubmission(artifact as WorkArtifact,{owner,task:d.task,deliveryId:d.id,releaseId:d.releaseId,inputs,bindings:run}).then(send)
    : send(artifact);
  function send(work:unknown){
    const payload={releaseId:d.releaseId,inputs,artifact:work,...(run?{run}:{})};
    return submitPractice({owner,course:d.task.courseId,task:d.task.id,revision:d.releaseId,
      delivery:d.id,previous:d.history[0]?.id},payload,async requestId=>{
        const confirmation=d.task.submissionMode==="definition"
          ? await definitionConfirmation(owner,d.task,inputs,{deliveryId:d.id,releaseId:d.releaseId,artifact}) : undefined;
        if(!d.started)await startDelivery(d);
        return classRequest<{id:string}>("submit",{id:d.id},{...payload,requestId,...(confirmation?{confirmation}:{})});
      });
  }
}
export function withdrawDelivery(d:PracticeDelivery,id:string) {
  const row=d.history.find(h=>h.id===id)??(d.latest?.id===id?d.latest:null);
  if(!row||!deliveryActions(d).canWithdraw(row))throw Error(practiceConflict.withdrawn);
  return withdrawReceipt(row);
}
export function withdrawReceipt(row:{id:string;withdrawn_at?:string|null}) {
  if(!practiceLifecycle().canWithdraw(row))throw Error(practiceConflict.withdrawn);
  return classRequest("withdraw",{},{id:row.id,source:"panel"});
}
