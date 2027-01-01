import { createEditorV2, createNodeV2, createWorkflowV2, stateBinding } from "@/features/workflow/domain/v2/factory";
import type { WorkflowTemplateDetail } from "@/features/workflow/domain/v2/types";
import type { PracticeSettings } from "@/features/course/classroom/model";

// Ordinary V2 documents. Both cases run locally without a model, secrets or remote tools.
function surveyTemplate(workflowId: string, name: string, labels: string[]): WorkflowTemplateDetail {
  const definition = createWorkflowV2(name);
  definition.workflowId = workflowId;
  definition.revision = 1;
  definition.description = "分别输入" + labels.join("和") + "，计算问卷总数。";
  definition.inputSchema = {type:"object", properties:{
    first:{type:"number",title:labels[0],minimum:0}, second:{type:"number",title:labels[1],minimum:0},
  }, required:["first","second"],additionalProperties:false};
  definition.outputSchema = {type:"object",properties:{total:{type:"number",title:"问卷总数"}},required:["total"],additionalProperties:false};
  const add = createNodeV2("core.transform","count");
  add.label = "汇总问卷";
  add.config.operationRef = "core.add";
  add.inputs = {left:{source:"input",pointer:"/first",onMissing:{mode:"error"}},
    right:{source:"input",pointer:"/second",onMissing:{mode:"error"}}};
  add.writes = {total:"/value"};
  definition.state.schema = definition.outputSchema;
  definition.state.initial = {total:0};
  definition.nodes.splice(1,0,add);
  definition.transitions = [{id:"collect",from:"start",outlet:"next",to:"count"},{id:"report",from:"count",outlet:"next",to:"end"}];
  definition.outputBindings = {total:stateBinding("/total")};
  return {workflowId,name,description:definition.description,purpose:"course",definition,editor:createEditorV2(definition)};
}

export const templates = [
  surveyTemplate("sample-survey-count","示例 · 按出行方式汇总",["步行人数","其他出行人数"]),
  surveyTemplate("sample-survey-groups","示例 · 按组别汇总",["第一组份数","第二组份数"]),
];
export const surveyCases:PracticeSettings = {
  submissionMode:"results",minimumRuns:2,
  guidance:{source:"preset",criteria:[
    {id:"first",name:"第一组数量正确",description:"步行与其他出行的人数之和应为 24。"},
    {id:"second",name:"第二组数量正确",description:"步行与其他出行的人数之和应为 18。"},
  ]},
  inputSchema:templates[0].definition.inputSchema,outputSchema:templates[0].definition.outputSchema,
  cases:[{id:"weekday",name:"第一组问卷",input:{first:12,second:12}},
    {id:"weekend",name:"第二组问卷",input:{first:9,second:9}}],
  resultFields:["weekday","weekend"].map(caseId=>({caseId,field:"total",type:"number",required:true})),
};
