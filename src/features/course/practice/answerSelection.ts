import { browserWorkflow } from "@/shared/browser/release";
import { workflowApiV2 } from "@/features/workflow/application/v2/useWorkflowV2Controller";
import { BrowserWorkflowApi } from "@/features/workflow/browser/BrowserWorkflowApi";
import { confirmAnswerWork,linkedWorkSchema,projectAnswerWork,readCloudAnswerWork,type WorkSelection,type AnswerScope } from "./linkedAnswer";

const origin=browserWorkflow?"browser":"server";
export function answerSelection(workflowId:string,revision:number,name:string):WorkSelection {
  return {origin,workflowId,revision,name};
}

export async function freezeAnswerWork(scope:AnswerScope,text:string,selected:WorkSelection) {
  if(selected.origin!==origin)throw Error("关联作品来自其他环境，请重新选择并确认。");
  const {workflowId,revision}=selected;
  let work;
  if(workflowApiV2 instanceof BrowserWorkflowApi){
    const changed=()=>Error("账号已切换，请重新选择作品。");
    if(await workflowApiV2.currentOwner()!==scope.owner)throw changed();
    const {document,references}=await workflowApiV2.taskDefinition(workflowId,revision);
    if(await workflowApiV2.currentOwner()!==scope.owner)throw changed();
    work=projectAnswerWork("browser",document.definition,references);
  }else{
    work=await readCloudAnswerWork(workflowId,revision,(id,v)=>workflowApiV2.get(id,v));
  }
  if(work.workflowId!==workflowId || work.revision!==revision || work.name!==selected.name)
    throw Error("所选作品版本已变化，请重新选择。");
  const checked=linkedWorkSchema.safeParse({...work,confirmation:await confirmAnswerWork(scope,text,work)});
  if(!checked.success)throw Error("无法确认作品定义，请打开原作品核对版本。");
  return checked.data;
}
