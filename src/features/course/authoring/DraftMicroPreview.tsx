import {previewMicroChoices,type IssuedMicroVersion} from "./previewMicroChoices";
import { RichTextContent } from "@/shared/content/RichTextContent";
import type { LearningContent } from "@/shared/content/richText";
import { NativeInteraction, initialAnswer } from "@/features/learning/micro/NativeInteraction";
import { lazy,Suspense,useEffect,useMemo,useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import { isMicroInteractionCorrect,type H5PContentDescriptor,type H5PResult,type MicroInteraction,type MicroLearningAnswer,type MicroLearningPath } from "@/features/learning/micro/microLearning";

const H5PPlayer=lazy(()=>import("@/features/learning/micro/H5PInteraction").then((module)=>({default:module.H5PInteraction})));

export function DraftMicroPreview({paths,knowledgeId,issued}:{paths:MicroLearningPath[];knowledgeId:string;issued?:readonly IssuedMicroVersion[]}) {
  const candidates=previewMicroChoices(paths,knowledgeId,issued);
  const [selection,choose]=useState("");
  const current=candidates.find(row=>row.id===selection)??candidates[0];
  if(!current)return null;
  return <section className="atlas-drawer-section">
    <h3>微学习预览</h3>
    <p>模拟学习，不写入学生记录。</p>
    {candidates.length>1 && <label>选择微学习<select value={current.id} onChange={e=>choose(e.target.value)}>
      {candidates.map(item=><option value={item.id} key={item.id}>{item.label}</option>)}
    </select></label>}
    <p>{current.label}</p>
    {current.path ? <PreviewPath key={JSON.stringify([knowledgeId,current.id,current.path.revision])} path={current.path}/> :
      <p role="status">课程固定的微学习版本暂不可用，请核对发布内容。</p>}
  </section>;
}

function PreviewPath({path}:{path:MicroLearningPath}){
  const steps=useMemo(()=>path?.units.slice().sort((left,right)=>left.position-right.position).flatMap((unit)=>unit.steps)??[],[path]);
  const [index,setIndex]=useState(0),[answer,setAnswer]=useState<MicroLearningAnswer>(""),[feedback,setFeedback]=useState<LearningContent|null>(null),[correct,setCorrect]=useState(false); useEffect(()=>{setIndex(0);},[path?.id]); useEffect(()=>{setAnswer(initialAnswer(steps[index]?.interaction));setFeedback(null);setCorrect(false);},[path?.id,index,steps]); if(!path)return null;const step=steps[index];
  if(!step)return <section className="atlas-drawer-section"><p>还没有可预览的学习步骤。</p></section>;
  const check=()=>{const correct=!step.interaction||isMicroInteractionCorrect(step.interaction,answer);setCorrect(correct);setFeedback(correct?step.successFeedback??(step.interaction?"互动已完成。":"已浏览本页。"):step.retryFeedback??"请重试。");}; const interaction=step.interaction;
  const next=()=>{setAnswer("");setFeedback(null);if(index<steps.length-1)setIndex(index+1);};
  return <section className="atlas-drawer-section"><p>第 {index+1} 步，共 {steps.length} 步</p><strong>{step.title}</strong><RichTextContent body={step.body}/><PreviewInteraction key={`${path.id}:${step.id}:${JSON.stringify(step.interaction)}`} interaction={interaction} answer={answer} onAnswer={(value)=>{setAnswer(value);setFeedback(null);setCorrect(false);}} onH5P={(result)=>{setCorrect(result.completed&&(interaction?.type!=="h5p"||interaction.completionPolicy==="completed"||result.success===true));setFeedback(result.completed&&(interaction?.type!=="h5p"||interaction.completionPolicy==="completed"||result.success===true)?step.successFeedback??"H5P 已通过。":step.retryFeedback??"H5P 尚未满足完成条件。");}} />
    <div className="course-authoring-inline-actions">{interaction?.type!=="h5p"?<button disabled={Boolean(interaction)&&!(Array.isArray(answer)?answer.length:answer)} onClick={check}>{interaction?"检查":"继续"}</button>:null}{correct&&index<steps.length-1?<button onClick={next}>下一步</button>:null}{index>0?<button onClick={()=>{setIndex(index-1);setFeedback(null);}}>上一步</button>:null}</div>{feedback?<div role="status"><RichTextContent body={feedback}/></div>:null}</section>;
}

function PreviewInteraction({interaction,answer,onAnswer,onH5P}:{interaction?:MicroInteraction;answer:MicroLearningAnswer;onAnswer(value:MicroLearningAnswer):void;onH5P(result:H5PResult):void}) {
  if(!interaction)return null;
  if(interaction.type!=="h5p")return <NativeInteraction step={{id:"preview",kind:"interaction",title:"",body:"",interaction}} answer={answer} completed={false} onAnswer={onAnswer}/>;
  if(interaction.type==="h5p")return <AuthoringH5P contentRef={interaction.contentRef} onResult={onH5P}/>;
  return null;
}

function AuthoringH5P({contentRef,onResult}:{contentRef:string;onResult(result:H5PResult):void}) {
  const [descriptor,setDescriptor]=useState<H5PContentDescriptor|null>(null),[error,setError]=useState(false);
  useEffect(()=>{let live=true;void apiRequest<H5PContentDescriptor>("/api/micro",{method:"POST",body:JSON.stringify({action:"resolve-h5p-content",contentRef})}).then((value)=>{if(live)setDescriptor(value);}).catch(()=>{if(live)setError(true);});return()=>{live=false;};},[contentRef]);
  if(error)return <p role="alert">该 H5P contentRef 不可用；发布也会被阻止。</p>;if(!descriptor)return <p>正在加载 H5P Preview…</p>;
  return <Suspense fallback={<p>正在载入 H5P Runtime…</p>}><H5PPlayer descriptor={descriptor} onResult={(_,result)=>onResult(result)}/></Suspense>;
}
