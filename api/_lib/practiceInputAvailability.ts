import type {SupabaseClient} from "@supabase/supabase-js";
import type {PracticeTask} from "../../src/features/course/classroom/model.js";
import {fieldSchema,matchingFieldSchema,type OutputReference} from "../../src/features/course/learningPoints/outputContract.js";
import {compatibleInput,type OutputSnapshot} from "../../src/features/course/learningPoints/outputSnapshot.js";
import type {JsonSchema} from "../../src/features/workflow/domain/v2/types.js";
import {dataOrThrow} from "./query.js";

type Consumer=Pick<PracticeTask,"id"|"courseId"|"inputSchema"|"mode"|"starter"|"outputContract">;
type Candidate={
  input:string; required:boolean; kind:OutputSnapshot["type"]|null;
  field_value:OutputSnapshot["value"]; source_schema:JsonSchema|null; supplied:boolean; partial:boolean;
};

// A candidate is not the learner's selection. The server sees just the
// referenced field, never a whole run. Nothing here reaches the model except
// the consumer's own field name, requirement and tri-state availability.
export function inputAvailability(task:Consumer,links:readonly OutputReference[],rows?:readonly Candidate[]){
  return links.map(({input,required})=>{
    const found=rows?.filter(row=>row.input===input && row.required===required);
    const usable=found?.some(row=>{
      if(row.partial || !row.kind)return false;
      if(!row.supplied && row.kind!=="workflow" &&
        !matchingFieldSchema(fieldSchema(task,"input",input),row.source_schema??undefined))return false;
      return compatibleInput(task,input,{type:row.kind,value:row.field_value});
    });
    return {input,required,available:usable?true:!rows || found?.some(row=>row.partial)?null:false};
  });
}

export async function readInputAvailability(db:SupabaseClient,actor:string,task:Consumer,
  permitted:boolean,scope?:{id:string;releaseId:string}){
  const links=task.outputContract?.references??[];
  if(!permitted || !links.length)return inputAvailability(task,links);
  const answer=await db.rpc("practice_input_candidates",{
    p_actor:actor,p_delivery:scope?.id??null,p_release:scope?.releaseId??null,
    p_course:scope?null:task.courseId,p_task:scope?null:task.id,
  });
  const rows=dataOrThrow(answer.data as Candidate[]|null,answer.error,"Read authorized practice inputs");
  const complete=rows && links.every(link=>rows.some(row=>row.input===link.input && row.required===link.required));
  return inputAvailability(task,links,complete?rows:undefined);
}
