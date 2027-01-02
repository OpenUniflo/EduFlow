import {scoringIssue,type Scoring,type TrialScoring} from "./exerciseScoring";
import {validateMicroInteraction, type MicroInteraction, type MicroLearningPath, type MicroStep, type MicroUnit} from "@/features/learning/micro/microLearning";

export const exerciseLabels={
  choice:"单选","multiple-choice":"多选",judgment:"判断＋理由",pair:"配对",ordering:"排序",scenario:"情境简答",
  explanation:"讲解",feedback:"反馈",summary:"总结","fill-blank":"填空",trace:"定位错误步骤","mini-workflow":"小型工作流",h5p:"H5P 互动"
};
export type ExerciseKind=keyof typeof exerciseLabels;
export const exerciseKinds=Object.keys(exerciseLabels) as ExerciseKind[];
// Additional authoring/feedback metadata belongs only to the isolated preview.
// Native interactions remain the authority for answers that have a fixed key.
type Rubric={reference:string;criteria:string[]};
export type Exercise=MicroStep & {scoring?:Scoring;trialScoring?:TrialScoring;series?:number[];seriesLabel?:string;seriesUnit?:string;hint?:string;example?:string;exercise?:{type:"pair"}|{type:"judgment";reason:Extract<MicroInteraction,{type:"choice"}>|Rubric}|({type:"scenario"}&Rubric)};
export const newId=(prefix:string)=>prefix+"-"+crypto.randomUUID();
export const rubric=():Rubric=>({reference:"",criteria:[""]});
export const choice=():Extract<MicroInteraction,{type:"choice"}>=>({type:"choice",options:["",""],correctIndex:-1});
export function newExercise(type:ExerciseKind):Exercise{
  const step:Exercise={id:newId("micro-step"),kind:"interaction",title:exerciseLabels[type],body:""};
  const items=["",""];
  switch(type){
    case "choice":step.interaction=choice();break;
    case "multiple-choice":step.interaction={type,options:items,correctIndexes:[]};break;
    case "judgment":step.interaction={type:"choice",options:["正确","错误"],correctIndex:-1};step.exercise={type,reason:choice()};break;
    case "pair":step.interaction={type:"categorize",items:items.map(label=>({id:newId("pair"),label})),categories:items,correctCategories:items};step.exercise={type};break;
    case "scenario":step.kind="application";step.exercise={type,...rubric()};break;
    case "ordering":step.interaction={type,items,correctOrder:items};break;
    case "fill-blank":step.interaction={type,answers:[""]};break;
    case "trace":step.interaction={type,steps:items.map(label=>({id:newId("trace"),label})),correctStepId:""};break;
    case "mini-workflow":step.interaction={type,nodes:items,correctOrder:items};break;
    case "h5p":step.interaction={type,adapter:"h5p-standalone",completionPolicy:"passed",contentRef:""};break;
    default:step.kind=type;
  }
  return step;
}
export function labelFor(step:Exercise){
  const kind=step.exercise?.type??step.interaction?.type??step.kind;
  return Object.prototype.hasOwnProperty.call(exerciseLabels,kind)?exerciseLabels[kind as ExerciseKind]:"互动";
}
export const newGroup=(pathId:string,index:number):MicroUnit=>({
  id:newId("micro-unit"),pathId,position:index,title:"第 "+(index+1)+" 组",estimatedMinutes:3,required:true,steps:[]
});
export function newPath(courseId:string,knowledgeId:string,required:boolean):MicroLearningPath{
  const id=newId("micro");
  return {id,courseId,knowledgeId,scope:"course",title:"未命名练习",estimatedMinutes:8,mode:"learn",required,status:"draft",units:[newGroup(id,0)]};
}
export function checkExercise(step:Exercise) {
  if(!step.title.trim()||(typeof step.body==="string"?!step.body.trim():!step.body.content?.length))return "请填写题目名称和内容";
  const scoring=scoringIssue(step);
  if(scoring)return scoring;
  const i=step.interaction;
  const extra=step.exercise;
  if(i){
    const items=i.type==="choice"||i.type==="multiple-choice"?i.options:i.type==="ordering"||i.type==="mini-workflow"?i.correctOrder:
      i.type==="categorize"?i.items.map(item=>item.label):i.type==="trace"?i.steps.map(item=>item.label):[];
    if(items.some(item=>!item.trim())||new Set(items.map(t=>t.trim())).size!==items.length)return "请填完整各项，内容不要重复";
    if(i.type==="categorize"&&i.categories.some(t=>!t.trim()))return "请填写每项对应的内容";
    if(i.type==="categorize"&&extra?.type==="pair"&&new Set(i.categories.map(t=>t.trim())).size!==i.categories.length)return "右侧内容不要重复";
    const issue=validateMicroInteraction(i)[0];
    if(issue)return i.type==="choice"||i.type==="multiple-choice"?"请选出正确答案":issue;
  }
  const guide=extra?.type==="judgment"?extra.reason:extra?.type==="scenario"?extra:undefined;
  if(guide){
    if("reference" in guide){
      if(!guide.reference.trim()||!guide.criteria.length||guide.criteria.some(t=>!t.trim()))return "请填写参考回答和评价要点";
    }else if(guide.options.some(t=>!t.trim())||new Set(guide.options.map(t=>t.trim())).size!==guide.options.length||validateMicroInteraction(guide).length)return "请填写理由并选出正确项";
  }
}
export function pathIssue(path:MicroLearningPath,complete=true) {
  if(!path.title.trim()||path.estimatedMinutes<1)return {message:"请补充整套名称和预计用时"};
  if(complete&&!path.units.length)return {message:"请先添加分组和题目"};
  const all=new Set(path.units.flatMap(u=>u.steps.map(s=>s.id)));
  for(const unit of path.units){
    if(!unit.title.trim()||unit.estimatedMinutes<1)return {message:"请补充分组名称和预计用时",group:unit.id};
    if(complete&&!unit.steps.length)return {message:"请添加题目或移除空分组",group:unit.id};
    for(const step of unit.steps){
      const issue=checkExercise(step);
      if(issue)return {message:issue,step:step.id};
      if([step.transition?.nextStepId,step.transition?.retryStepId].some(id=>id&&!all.has(id)))return {message:"跳转目标已移除，请撤销删除",step:step.id};
    }
  }
}
// Position is a gap in the original destination list, even during multi-select.
export function placeSteps(path:MicroLearningPath, ids:readonly string[], group:string, gap:number,insert:Exercise[]=[]){
  const picked=new Set(ids);
  const moving=path.units.flatMap(u=>u.steps.filter(s=>picked.has(s.id)));
  if(!path.units.some(u=>u.id===group)||(!moving.length&&!insert.length))return path;
  return {...path,units:path.units.map(u=>{
    const steps=u.steps.filter(s=>!picked.has(s.id));
    if(u.id===group)steps.splice(u.steps.slice(0,gap).filter(s=>!picked.has(s.id)).length,0,...moving,...insert);
    return {...u,steps};
  })};
}
export function changeGroupOrder(path:MicroLearningPath,from:number,to:number){
  const units=path.units.slice();
  if(to<0||to>=units.length||from===to)return path;
  units.splice(to,0,...units.splice(from,1));
  return {...path,units:units.map((u,position)=>({...u,position}))};
}
