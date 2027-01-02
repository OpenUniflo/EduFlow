import type {MicroLearningAnswer} from "@/features/learning/micro/microLearning";
import type {Exercise} from "./exerciseDraft";
import {matchedItems,scoreLines,scoreTrial,trialScoring} from "./exerciseScoring";

// Classroom preview only. Compile guidance to a small vocabulary of teaching
// strategies. Never interpolate author instructions in the student's reply.
const prompts = {
  trace:"假如几个人共用一个账号，事后能判断是谁做了操作吗？",
  scope:"谁有权批准？想一想，许可的范围包括这次用途吗？",
  evidence:"能从材料里找到一句支持你判断的话或一个具体数字吗？",
  contrast:"把两个容易混淆的情况放在一起，哪一个条件不同？",
  example:"想一个只改变一个条件的例子，原来的判断还成立吗？",
  ask:"先说说你判断的依据。如果去掉这个条件，结论会变吗？",
  encourage:"你已经迈出了第一步。试着用自己的话说明判断的理由。"
};
function approach(step:Exercise){
  switch(step.exercise?.type??step.interaction?.type){
    case "judgment":return "把判断和理由分开看。理由能直接支持你的判断吗？";
    case "scenario":return "先说明你的决定，再补上依据和下一步具体做法。";
    case "pair":return "先找最确定的一对，再检查剩下的每一项是否对应。";
    case "ordering":return "想一想，哪一步必须先完成，后面的步骤才能开始？";
    case "multiple-choice":return "逐项核对条件。检查有没有不符合的选项，或漏掉符合的选项。";
    default:return "找出题目中最关键的限制，再逐项排除不符合的做法。";
  }
}
export function practiceResponse(step:Exercise,answer:MicroLearningAnswer,reason:string,submitted:boolean,question="") {
  const cfg=trialScoring(step);
  const lines=scoreLines(step);
  const matches=matchedItems(step,answer,reason);
  const multi=step.interaction?.type==="multiple-choice";
  const structural=step.exercise?.type==="pair"||step.interaction?.type==="ordering";
  const relevant=lines.flatMap((line,i)=>{
    if(!submitted||!cfg)return [];
    const omitted=multi&&line.correct&&!matches[i];
    if(!omitted&&!matches[i]&&!structural&&line.group!=="criterion")return [];
    const rule=cfg.rules[i];
    const points=matches[i]?rule.selected:rule.missed;
    return [{index:i,omitted,points,cue:omitted?rule.omittedCue:rule.cue,miss:matches[i]!==line.correct}];
  });
  const cue=relevant.find(r=>r.miss&&r.cue)?.cue??relevant.find(r=>r.cue)?.cue??cfg?.cue;
  const score=submitted?scoreTrial(step,answer,reason):undefined;
  const criterion=lines.find((l,i)=>l.group==="criterion"&&!matches[i]);
  const example=/举例|例子|打个比方|类比/.test(question);
  const follow=example?step.example||prompts.example:cue?prompts[cue]:approach(step);
  const lead=question.trim()?(/为什么|为何|原因/.test(question)?"我们从判断依据看。":
    /直接|答案|几分/.test(question)?"先用题目里的条件检验你的想法。":example?"":"我们把这个问题拆开看。"):"";
  const hint=step.hint||follow;
  if(!score)return {score,relevant,response:lead+(example?follow:hint)};
  const wrong=lines.findIndex((l,i)=>matches[i]!==l.correct&&l.group!=="criterion");
  let evaluation=wrong<0?"你的回答符合题目要求。":"再想一想。";
  if(score.points===null){
    evaluation=criterion?"对照「"+criterion.label+"」，看看你的回答是否给出了具体依据。":"保留这次回答，得分还需要复核。";
  }else if(wrong>=0){
    if(step.interaction?.type==="ordering")evaluation+="从第 "+(wrong+1)+" 步开始核对。";
    else if(step.interaction?.type==="categorize")evaluation+="再检查「"+step.interaction.items[wrong].label+"」对应的内容。";
    else if(step.exercise?.type==="judgment"&&lines[wrong].group==="reason")evaluation="判断正确，再想一想理由。";
    else if(multi)evaluation+=lines[wrong].correct?"还有选项遗漏。":"有选项超出了题目范围。";
    else if(typeof answer==="string")evaluation+="「"+answer+"」是否满足题目的限制？";
  }
  if(!step.scoring&&!step.trialScoring&&!question.trim()){
    const prior=wrong>=0?step.retryFeedback:step.successFeedback;
    if(typeof prior==="string"&&prior.trim())evaluation=prior;
  }
  const legacy=relevant.find(r=>!r.omitted&&matches[r.index])?.index;
  const feedback=legacy!==undefined?cfg?.rules[legacy]?.feedback:undefined;
  return {score,relevant,response:lead+((feedback&&!question.trim())?feedback:evaluation+follow)};
}
