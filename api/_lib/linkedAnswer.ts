import {isDeepStrictEqual} from "node:util";
import type {SupabaseClient} from "@supabase/supabase-js";
import type {LinkedAnswerWork} from "../../src/shared/learning/assignmentAttempt.js";
import {confirmAnswerWork,linkedWorkSchema,projectAnswerWork,readCloudAnswerWork,type AnswerScope} from "../../src/features/course/practice/linkedAnswer.js";
import {ApiError} from "./http.js";
import {planCPreview} from "./planCPreview.js";
import {usesBrowserAI} from "./runtime.js";
import {readWorkflowDocument} from "./workflowV2.js";
import {workflowSecretProjection} from "./workflowV2Protocol.js";

// This is called only after authorizing the precise question and excluding
// receipt retries. A local declaration is never resolved as a cloud work.
export async function requireAnswerWork(client:SupabaseClient,scope:AnswerScope,text:string,work:LinkedAnswerWork){
  const browser=usesBrowserAI();
  if(!planCPreview() || work.origin!==(browser?"browser":"server"))
    throw new ApiError(409,"linked_work_unavailable","当前环境无法核对关联作品，请回到原环境提交。");
  const changed=()=>new ApiError(409,"linked_work_changed","账号、任务或关联作品已变化，请重新选择版本并确认。");
  const {confirmation,...content}=linkedWorkSchema.parse(work);
  if(confirmation!==await confirmAnswerWork(scope,text,content) || !isDeepStrictEqual(workflowSecretProjection(content),content))
    throw changed();
  try {
    const expected=browser
      ? projectAnswerWork("browser",content.definition,content.references)
      : await readCloudAnswerWork(content.workflowId,content.revision,
        (id,revision)=>readWorkflowDocument(client,scope.owner,id,revision));
    if(!isDeepStrictEqual(expected,content))throw changed();
  } catch(error) {
    if(error instanceof ApiError && error.status>=500)throw error;
    throw changed();
  }
}
