import {Button} from "@/shared/ui/Button";
import {ArrowLeft,RotateCcw} from "lucide-react";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import {createPortal} from "react-dom";
import {labelFor,type Exercise} from "./exerciseDraft";
import "./exercise.css";
import {previewMicroChoices,type IssuedMicroVersion} from "./previewMicroChoices";
import { RichTextContent } from "@/shared/content/RichTextContent";
import type { LearningContent } from "@/shared/content/richText";
import { NativeInteraction, initialAnswer } from "@/features/learning/micro/NativeInteraction";
import { lazy,Suspense,useEffect,useMemo,useRef,useState } from "react";
import { apiRequest } from "@/shared/api/apiClient";
import { isMicroInteractionCorrect,type H5PContentDescriptor,type H5PResult,type MicroInteraction,type MicroLearningAnswer,type MicroLearningPath } from "@/features/learning/micro/microLearning";

const H5PPlayer=lazy(()=>import("@/features/learning/micro/H5PInteraction").then((module)=>({default:module.H5PInteraction})));

export function DraftMicroPreview({paths,knowledgeId,issued}:{paths:MicroLearningPath[];knowledgeId:string;issued?:readonly IssuedMicroVersion[]}) {
  const candidates=previewMicroChoices(paths,knowledgeId,issued);
  const [selection,choose]=useState("");
  const current=candidates.find(row=>row.id===selection)??candidates[0];
  if(!current)return null;
  return <section className="atlas-drawer-section">
    <h3>小练习预览</h3>
    <p>模拟学习，不写入学生记录。</p>
    {candidates.length>1 && <label>选择小练习<select value={current.id} onChange={e=>choose(e.target.value)}>
      {candidates.map(item=><option value={item.id} key={item.id}>{item.label}</option>)}
    </select></label>}
    <p>{current.label}</p>
    {current.path ? <PreviewPath key={JSON.stringify([knowledgeId,current.id,current.path.revision])} path={current.path}/> :
      <p role="status">课程固定的小练习版本暂不可用，请核对发布内容。</p>}
  </section>;
}

export function ExerciseTrial({path,back,student=false}:{path:MicroLearningPath;back:()=>void;student?:boolean}){
  const [run,restart]=useState(0);
  return createPortal(<ModalDialog className="ef me-page" aria-label={student?"练习":"学生试做"} onDismiss={back}>
    <header className="me-head"><Button icon={<ArrowLeft size={16}/>} onClick={back}>{student?"返回课程":"返回"}</Button>
      <strong>{student?"自主练习":"学生试做"}</strong><small>不计学习进度</small>
      <Button className="me-end" icon={<RotateCcw size={16}/>} onClick={()=>restart(n=>n+1)}>重新试做</Button></header>
    <div className="me-scroll"><div className="me-trial"><h2>{path.title}</h2>
      <PreviewPath key={run} path={path} close={back}/>
    </div></div>
  </ModalDialog>,document.body);
}

function PreviewPath({path,close}:{path:MicroLearningPath;close?:()=>void}){
  const steps=useMemo(()=>path.units.slice().sort((a,b)=>a.position-b.position).flatMap(unit=>unit.steps),[path]);
  const [index,go]=useState(0);
  const responses=useRef(new Map<string,TrialResponse>());
  const step=steps[index];
  if(!step)return <p>还没有可预览的学习步骤。</p>;
  return <div className="me-run">
    <div className="me-between"><small>第 {index+1} 题　/　共 {steps.length} 题</small><small>{labelFor(step)}</small></div>
    <progress aria-label="当前题目" max={steps.length} value={index+1}/>
    <Attempt key={step.id} step={step} initial={responses.current.get(step.id)}
      remember={value=>responses.current.set(step.id,value)} previous={index?()=>go(index-1):undefined}
      last={index===steps.length-1} next={index<steps.length-1?()=>go(index+1):close}/>
  </div>;
}

function Pairing({data,answer,set}:{data:Extract<MicroInteraction,{type:"categorize"}>;answer:MicroLearningAnswer;set:(value:string[])=>void}){
  const [active,pick]=useState<number>();
  const values=data.items.map((_,n)=>Array.isArray(answer)&&typeof answer[n]==="string"?String(answer[n]):"");
  const options=useMemo(()=>{
    const options=[...data.categories];
    for(let i=options.length-1;i>0;i--){const j=Math.floor(Math.random()*i);[options[i],options[j]]=[options[j],options[i]];}
    return options;
  },[data]);
  return <><p>先选左项，再选右项。重新选择可更换配对。</p><div className="me-grid">
    <div>{data.items.map(({id,label},n)=><Button key={id} aria-pressed={active===n} onClick={()=>pick(n)}><b>{n+1}</b>{label}</Button>)}</div>
    <div>{options.map(t=><Button key={t} data-matched={values.includes(t)} disabled={active===undefined} onClick={()=>{
      set(values.map((v,i)=>i===active?t:v===t?"":v));pick(undefined);
    }}>{values.includes(t)&&<b>{values.indexOf(t)+1}</b>}{t}</Button>)}</div>
  </div><small role="status">已配对 {values.filter(Boolean).length} / {values.length}</small></>;
}
type TrialResponse={answer:MicroLearningAnswer;reason:string;result?:"right"|"retry"|"review"};
function Attempt({step,previous,next,last,initial,remember}:{step:Exercise;previous?:()=>void;next?:()=>void;last:boolean;
  initial?:TrialResponse;remember:(value:TrialResponse)=>void;
}){
  const d=step.interaction,x=step.exercise;
  const [answer,answering]=useState<MicroLearningAnswer>(()=>initial?.answer??initialAnswer(d));
  const [reason,explain]=useState(initial?.reason??"");
  const [result,mark]=useState<TrialResponse["result"]>(initial?.result);
  function leave(action?:()=>void){
    remember({answer,reason,result});action?.();
  }
  const guide=x?.type==="scenario"?x:x?.type==="judgment"&&"reference" in x.reason?x.reason:undefined;
  const answered=!d||(Array.isArray(answer)?answer.length>0&&(!d || d.type!=="categorize"||answer.filter(Boolean).length===d.items.length):!!answer);
  function check(){
    if(d&&!isMicroInteractionCorrect(d,answer))return mark("retry");
    if(x?.type==="judgment"&&"type" in x.reason&&!isMicroInteractionCorrect(x.reason,reason))return mark("retry");
    mark(guide?"review":"right");
  }
  const feedback:LearningContent=result==="retry"?step.retryFeedback||"再想一想，调整后重新检查。":step.successFeedback||"回答正确。";
  const update=(value:MicroLearningAnswer)=>{answering(value);mark(undefined);};
  const done=result==="review"||result==="right"||!d&&!guide;
  return <section className="me-sheet">
    {step.title!==labelFor(step)&&<h3>{step.title}</h3>}
    <RichTextContent body={step.body}/>
    {x?.type==="pair"&&d?.type==="categorize"?<Pairing data={d} answer={answer} set={update}/>:
    <PreviewInteraction interaction={d} answer={answer} onAnswer={update}
      onH5P={r=>mark(r.completed&&(d?.type!=="h5p"||d.completionPolicy==="completed"||r.success===true)?"right":"retry")}/>}
    {x?.type==="judgment"&&"type" in x.reason&&<><strong>选择理由</strong>
      <PreviewInteraction interaction={x.reason} answer={reason} onAnswer={v=>{explain(String(v));mark(undefined);}} onH5P={()=>{}}/></>}
    {guide&&<label>{x?.type==="judgment"?"判断理由":"我的回答"}<textarea rows={4} maxLength={500} value={reason} onChange={e=>{explain(e.target.value);mark(undefined);}}/></label>}
    {result&&<div className="me-note" role="status">{result==="review"&&guide?<><strong>对照参考回答</strong><p>{guide.reference}</p>
      <ul>{guide.criteria.map((t,n)=><li key={n}>{t}</li>)}</ul><small>仅供自查，不自动判分。</small></>:<RichTextContent body={feedback}/>}</div>}
    <div className="me-between"><Button disabled={!previous} onClick={()=>leave(previous)}>上一步</Button>
      {done?next?<Button variant="primary" onClick={()=>leave(next)}>{last?"结束试做":"下一步"}</Button>:<small>已到最后一题</small>:
        d?.type!=="h5p"&&<Button variant="primary" disabled={!answered||((!!guide||x?.type==="judgment")&&!reason.trim())} onClick={check}>{guide?"查看参考回答":"检查答案"}</Button>}</div>
  </section>;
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
