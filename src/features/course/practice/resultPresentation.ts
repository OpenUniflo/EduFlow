import {classroomSubmissionLabel} from "../classroom/labels";
import type {PracticeSettings} from "../classroom/model";
import {resultOptions,type ResultField} from "./resultContract";

const fieldTypes:Record<ResultField["type"],string>={
  string:"文本",number:"数值",integer:"整数",boolean:"是或否",array:"列表",
};

export function resultFieldLabel({field,type,schema}:ReturnType<typeof resultOptions>[number]){
  const name=typeof schema.title==="string" && schema.title.trim() || field;
  const raw=schema.unit??schema["x-unit"];
  const unit=typeof raw==="string" && raw.trim() && !name.includes(raw.trim()) ? raw.trim() : "";
  return {name,unit,type:fieldTypes[type]};
}

/** The shared publication summary also serves the API. Keep its wording for
 * delivery and thresholds, and present fields using the authorized schema. */
export function submissionSummary(task:PracticeSettings){
  if(task.submissionMode!=="results" || !task.resultFields?.length)return classroomSubmissionLabel(task);
  const options=resultOptions(task.outputSchema);
  const cases=task.cases.flatMap(sample=>{
    const fields=task.resultFields?.filter(field=>field.caseId===sample.id)??[];
    if(!fields.length)return [];
    const labels=fields.map(item=>{
      const option=options.find(option=>option.field===item.field && option.type===item.type);
      const {name,unit}=option?resultFieldLabel(option):{name:item.field,unit:""};
      return name+(unit?"（"+unit+"）":"")+" · "+(item.required?"必交":"选交");
    });
    return [sample.name+" · "+labels.join("、")+"。"];
  });
  return classroomSubmissionLabel({...task,resultFields:[]})+cases.join("");
}
