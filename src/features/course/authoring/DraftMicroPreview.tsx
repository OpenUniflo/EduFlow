import {EduFlowAssistant} from "@/features/assistant/components/EduFlowAssistant";
import {deterministicMappingId} from "../mapping/deterministicId";
import {ExerciseChart} from "./ExerciseChart";
import {practiceResponse} from "./practiceResponse";
import {trialScoring} from "./exerciseScoring";
import "./exerciseTrial.css";
import {Button} from "@/shared/ui/Button";
import {ArrowLeft,RotateCcw,X,Ellipsis} from "lucide-react";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import {createPortal} from "react-dom";
import {labelFor,type Exercise} from "./exerciseDraft";
import "./exercise.css";
import {previewMicroChoices,type IssuedMicroVersion} from "./previewMicroChoices";
import { RichTextContent } from "@/shared/content/RichTextContent";
import type { LearningContent } from "@/shared/content/richText";
import { NativeInteraction, initialAnswer } from "@/features/learning/micro/NativeInteraction";
import { lazy,Suspense,useLayoutEffect,useEffect,useCallback,useMemo,useRef,useState } from "react";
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

type ExerciseDrawer = { draft:string; finish():void };
export function ExerciseTrial({path,back,student=false,drawer,sessionDraft}:{path:MicroLearningPath;back:()=>void;student?:boolean;drawer?:ExerciseDrawer;sessionDraft?:ExerciseDrawer}){
  const [run,restart]=useState(0);
  const [menu,show]=useState(false);
  const [muted,mute]=useState(false);
  const [chat,setChat]=useState(false);
  const [overlay,setOverlay]=useState(false);
  useLayoutEffect(()=>{
    if(!chat){setOverlay(false);return;}
    const narrow=window.matchMedia("(max-width:1050px)");
    const sync=()=>setOverlay(!!drawer || narrow.matches);
    sync();
    narrow.addEventListener("change",sync);
    return ()=>narrow.removeEventListener("change",sync);
  },[chat,drawer]);
  const [host,mount]=useState<HTMLDivElement|null>(null);
  function dismiss(){
    if(host?.querySelector(".eduflow-assistant.open"))window.dispatchEvent(new Event("eduflow:assistant-close"));
    else back();
  }
  const player = <>
    <PreviewPath key={run} path={path} close={back}
      tools={{student,drawer,sessionDraft:drawer??sessionDraft,menu:()=>show(true),muted:muted||menu,host,chat,setChat,overlay,run}}/>
    {overlay&&<div className="me-chat-veil" aria-hidden="true" onClick={dismiss}/>}
    <div className="me-help-host" ref={mount}/>
    {menu&&<ModalDialog className="me-settings me-trial-settings" aria-label="练习选项" onDismiss={()=>show(false)}>
      <div className="me-between"><h2>{path.title}</h2><Button variant="icon" aria-label="关闭选项" icon={<X size={18}/>} onClick={()=>show(false)}/></div>
      <p>{student?"自主练习":"学生试做"} · 不计学习进度</p>
      <Button onClick={()=>{mute(!muted);show(false);}}>{muted?"开启自动提示":"关闭自动提示"}</Button>
      <Button icon={<RotateCcw size={16}/>} onClick={()=>{
        if(window.confirm("本次回答将清空，重新试做？")){const session=drawer??sessionDraft;if(session)clearTrial(session.draft);restart(run+1);show(false);}
      }}>重新试做</Button>
      <Button variant="primary" onClick={()=>show(false)}>继续练习</Button>
    </ModalDialog>}
  </>;
  return drawer ? <div className="me-page me-focus me-drawer">{player}</div> :
    createPortal(<ModalDialog className="ef me-page me-focus" aria-label={student?"练习":"学生试做"} onDismiss={dismiss}>{player}</ModalDialog>,document.body);
}

function clearTrial(key:string) {
  try { sessionStorage.removeItem(key); } catch { /* tab storage unavailable */ }
}

function readTrial(key?:string): {step?:string; answers:Map<string,TrialResponse>} {
  if(key) try {
    const draft = JSON.parse(sessionStorage.getItem(key) || "null");
    if (draft && Array.isArray(draft.answers)) {
      const answers = new Map<string,TrialResponse>();
      for (const [id,response] of draft.answers) {
        if (typeof id !== "string" || typeof response?.reason !== "string") continue;
        const answer = response.answer;
        if (typeof answer === "string" || (Array.isArray(answer) && answer.every(item=>typeof item==="string" || typeof item==="number"))) {
          answers.set(id,{...response, result:["right","review","retry"].includes(response.result)?response.result:undefined});
        }
      }
      return {step:draft.step, answers};
    }
  } catch { /* unreadable draft */ }
  return {answers:new Map()};
}

type TrialTools={drawer?:ExerciseDrawer;sessionDraft?:ExerciseDrawer;run:number;chat:boolean;setChat:(open:boolean)=>void;overlay:boolean;student:boolean;menu:()=>void;muted:boolean;host:HTMLDivElement|null};
function PreviewPath({path,close,tools}:{path:MicroLearningPath;close?:()=>void;tools?:TrialTools}){
  const steps=useMemo(()=>path.units.slice().sort((a,b)=>a.position-b.position).flatMap(unit=>unit.steps),[path]);
  const draft = tools?.sessionDraft?.draft;
  const [saved] = useState(()=>readTrial(draft));
  const [index,go]=useState(()=>Math.max(0,steps.findIndex(item=>item.id===saved.step)));
  const [checked,setChecked]=useState(false);
  const responses=useRef(saved.answers);
  function store(step:string) {
    if (draft) try { sessionStorage.setItem(draft, JSON.stringify({step,answers:[...responses.current]})); }
    catch { /* Keep the active session usable in private mode. */ }
  }
  function move(to:number) {
    store(steps[to].id);
    go(to);
  }
  function finish() {
    if (tools?.sessionDraft) {
      clearTrial(tools.sessionDraft.draft);
      tools.sessionDraft.finish();
    } else close?.();
  }
  const actionTime=useRef(-Infinity);
  function accept(){
    const now=performance.now();
    if(now-actionTime.current<300)return false;
    actionTime.current=now;return true;
  }
  const step=steps[index] as Exercise|undefined;
  if(!step)return <div>还没有可预览的学习步骤。{close&&<Button onClick={close}>返回</Button>}</div>;
  return <div className="me-run" inert={tools?.overlay}>
    {tools?<header className="me-practice-head">
      {tools.drawer ? <span>{index+1}/{steps.length}</span> : <Button variant="icon" aria-label={tools.student?"返回课程":"返回"} icon={<X size={22}/>} onClick={close}/>}
      <progress aria-label="当前题目" aria-valuetext={"第 "+(index+1)+" 题，共 "+steps.length+" 题"} max={steps.length} value={index+(checked?1:0.15)}/>
      <Button variant="icon" aria-label="练习选项" icon={<Ellipsis size={24}/>} onClick={tools.menu}/>
    </header>:<div className="me-between"><small>第 {index+1} 题　/　共 {steps.length} 题</small><small>{labelFor(step)}</small></div>}
    <Attempt key={step.id} step={step} tools={tools} path={path} accept={accept} setChecked={setChecked} initial={responses.current.get(step.id)}
      remember={value=>{responses.current.set(step.id,value);store(step.id);}} previous={index?()=>move(index-1):undefined}
      last={index===steps.length-1} next={index<steps.length-1?()=>move(index+1):close && finish}/>
  </div>;
}

function ExerciseHelp({step,path,tools,active,feedback,reply}:{reply:(question:string)=>string;feedback?:string;step:Exercise;path:MicroLearningPath;tools:TrialTools;active:boolean}){
  const [bubble,show]=useState(false);
  const [dismissed,hide]=useState(false);
  const fallback=reply("");
  const help=useMemo(()=>({
    scope:"page:exercise:"+deterministicMappingId("trial",path.courseId??"",path.id,String(path.revision??"draft"),step.id,String(tools.run)),
    reply,hint:feedback||step.hint||fallback, example:feedback?undefined:step.example,
    onOpenChange:tools.setChat
  }),[path.courseId,path.id,path.revision,step.id,step.hint,step.example,feedback,tools.setChat,reply,fallback,tools.run]);
  useEffect(()=>{if(tools.chat)hide(true);},[tools.chat]);
  useEffect(()=>{
    if(!active||tools.muted||dismissed)return;
    const timer=window.setTimeout(()=>show(true),5000);
    return ()=>window.clearTimeout(timer);
  },[active,tools.muted,dismissed]);
  return <>
    <EduFlowAssistant dialogHost={tools.host} className="me-companion" exerciseHelp={help} contextLabel={step.title+" · 示例对话"}/>
    {bubble&&active&&!tools.muted&&!dismissed&&<div className="me-hint">
      <button type="button" onClick={()=>{hide(true);window.dispatchEvent(new Event("eduflow:assistant-open"));}}>{step.hint||"想一起看看这道题吗？"}</button>
      <Button variant="icon" aria-label="关闭本题提示" icon={<X size={15}/>} onClick={()=>hide(true)}/>
    </div>}
  </>;
}


export function Pairing({data,answer,set}:{data:Extract<MicroInteraction,{type:"categorize"}>;answer:MicroLearningAnswer;set:(value:string[])=>void}){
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
type TrialResponse={answer:MicroLearningAnswer;reason:string;result?:"right"|"retry"|"review";started:boolean};
function Attempt({step,previous,next,last,initial,remember,tools,path,accept,setChecked}:{setChecked:(value:boolean)=>void;step:Exercise;previous?:()=>void;next?:()=>void;last:boolean;
  tools?:TrialTools;path:MicroLearningPath;accept:()=>boolean;initial?:TrialResponse;remember:(value:TrialResponse)=>void;
}){
  const d=step.interaction,x=step.exercise;
  const [answer,answering]=useState<MicroLearningAnswer>(()=>initial?.answer??initialAnswer(d));
  const [reason,explain]=useState(initial?.reason??"");
  const [result,mark]=useState<TrialResponse["result"]>(initial?.result);
  const [started,start]=useState(initial?.started??false);
  useLayoutEffect(()=>setChecked(!!result),[result,setChecked]);
  const persist=useRef(remember);
  useLayoutEffect(()=>{persist.current=remember;});
  useLayoutEffect(()=>{
    if (tools?.sessionDraft && started) persist.current({answer,reason,result,started});
  },[answer,reason,result,started,tools?.sessionDraft?.draft]);
  const feedbackRef=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{if(result)feedbackRef.current?.scrollIntoView({block:"nearest"});},[result]);
  function leave(action?:()=>void){
    if(!accept())return;
    remember({answer,reason,result,started:true});action?.();
  }
  const guide=x?.type==="scenario"?x:x?.type==="judgment"&&"reference" in x.reason?x.reason:undefined;
  const answered=!d||(Array.isArray(answer)?answer.length>0&&(d.type!=="categorize"||answer.filter(Boolean).length===d.items.length):!!answer);
  function check(){
    if(!accept())return;
    start(true);
    if(d&&!isMicroInteractionCorrect(d,answer))return mark("retry");
    if(x?.type==="judgment"&&"type" in x.reason&&!isMicroInteractionCorrect(x.reason,reason))return mark("retry");
    mark(guide?"review":"right");
  }
  const rules=useMemo(()=>trialScoring(step)?.rules,[step]);
  const reply=useCallback((question:string)=>practiceResponse(step,answer,reason,!!result,question).response,[step,answer,reason,result]);
  const evaluation=result?practiceResponse(step,answer,reason,true):undefined;
  const score=evaluation?.score;
  const feedback:LearningContent=(score&&evaluation?.response)||(result==="retry"?step.retryFeedback||"再想一想，调整后重新检查。":step.successFeedback||"回答正确。");
  const update=(value:MicroLearningAnswer)=>{answering(value);mark(undefined);start(true);};
  const done=!!score||result==="review"||result==="right"||!d&&!guide;
  const charts=step.series&&d?.type==="choice"&&rules?.some(r=>r.chart);
  const selfCheck=result==="review"&&guide;
  return <>
    <section className="me-sheet" onPointerDown={()=>start(true)} onKeyDown={()=>start(true)}>
      <div className="me-question" data-chart={!!charts}>
        {!tools&&step.title!==labelFor(step)&&<h3>{step.title}</h3>}
        <div className="me-stem"><RichTextContent body={step.body}/></div>
        {step.series&&<p className="me-series">{step.seriesLabel} {step.series.join("、")} {step.seriesUnit}</p>}
        {step.series&&guide&&<ExerciseChart values={step.series} kind="line" labels/>}
        {d?.type==="multiple-choice"&&<small>可选多项</small>}
        {x?.type==="pair"&&d?.type==="categorize"?<Pairing data={d} answer={answer} set={update}/>:
        <PreviewInteraction interaction={d} answer={answer} onAnswer={update}
          optionVisual={charts?(i)=>{
            const kind=rules?.[i]?.chart;
            return kind&&step.series?<ExerciseChart kind={kind} values={step.series}/>:null;
          }:undefined}
          onH5P={r=>mark(r.completed&&(d?.type!=="h5p"||d.completionPolicy==="completed"||r.success===true)?"right":"retry")}/>}
        {x?.type==="judgment"&&"type" in x.reason&&<><strong>选择理由</strong>
          <PreviewInteraction interaction={x.reason} answer={reason} onAnswer={v=>{explain(String(v));mark(undefined);}} onH5P={()=>{}}/></>}
        {guide&&<label>{x?.type==="judgment"?"判断理由":"我的回答"}<textarea rows={4} maxLength={500} placeholder="写下你的想法…" value={reason} onChange={e=>{start(true);explain(e.target.value);mark(undefined);}}/></label>}
        <div ref={feedbackRef} role="status" className="me-evaluation">
          {result&&<>
            {score&&<strong>{score.points===null?"待复核":score.points+" / "+score.max+" 分"}</strong>}
            {selfCheck?<><p>{evaluation?.response}</p><details><summary>对照参考回答</summary><p>{guide.reference}</p>
              <ul>{guide.criteria.map((t,n)=><li key={n}>{t}</li>)}</ul><small>仅供自查，不自动判分。</small></details></>:<RichTextContent body={feedback}/>}
            {score&&<Button size="32" variant="ghost" onClick={()=>{update(initialAnswer(d));explain("");}}>再试一次</Button>}
          </>}
        </div>
      </div>
    </section>
    <footer className="me-practice-actions">
      {previous&&<Button variant="icon" icon={<ArrowLeft size={18}/>} aria-label="上一步" onClick={()=>leave(previous)}/>}
      {done?next?<Button variant="primary" onClick={()=>leave(next)}>{last?tools?.student?"完成练习":"结束试做":"下一题"}</Button>:<small>已到最后一题</small>:
        d?.type!=="h5p"&&<Button variant="primary" disabled={!answered||result==="retry"||((!!guide||x?.type==="judgment")&&!reason.trim())} onClick={check}>{guide?"查看参考回答":result==="retry"?"重新检查":"检查答案"}</Button>}
    </footer>
    {tools?.host&&<ExerciseHelp reply={reply} tools={tools} path={path} step={step} active={!started&&!result} feedback={result&&!selfCheck&&typeof feedback==="string"?feedback:undefined}/>}
  </>;
}

function PreviewInteraction({interaction,answer,onAnswer,onH5P,optionVisual}:{optionVisual?:(index:number)=>React.ReactNode;interaction?:MicroInteraction;answer:MicroLearningAnswer;onAnswer(value:MicroLearningAnswer):void;onH5P(result:H5PResult):void}) {
  if(!interaction)return null;
  if(interaction.type!=="h5p")return <NativeInteraction optionVisual={optionVisual} step={{id:"preview",kind:"interaction",title:"",body:"",interaction}} answer={answer} completed={false} onAnswer={onAnswer}/>;
  if(interaction.type==="h5p")return <AuthoringH5P contentRef={interaction.contentRef} onResult={onH5P}/>;
  return null;
}

function AuthoringH5P({contentRef,onResult}:{contentRef:string;onResult(result:H5PResult):void}) {
  const [descriptor,setDescriptor]=useState<H5PContentDescriptor|null>(null),[error,setError]=useState(false);
  useEffect(()=>{let live=true;void apiRequest<H5PContentDescriptor>("/api/micro",{method:"POST",body:JSON.stringify({action:"resolve-h5p-content",contentRef})}).then((value)=>{if(live)setDescriptor(value);}).catch(()=>{if(live)setError(true);});return()=>{live=false;};},[contentRef]);
  if(error)return <p role="alert">该 H5P contentRef 不可用；发布也会被阻止。</p>;if(!descriptor)return <p>正在加载 H5P Preview…</p>;
  return <Suspense fallback={<p>正在载入 H5P Runtime…</p>}><H5PPlayer descriptor={descriptor} onResult={(_,result)=>onResult(result)}/></Suspense>;
}
