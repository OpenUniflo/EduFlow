import {useState} from "react";
import {Bot,Eye,LockKeyhole} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import {NativeInteraction,initialAnswer} from "@/features/learning/micro/NativeInteraction";
import type {MicroLearningAnswer} from "@/features/learning/micro/microLearning";
import {checkExercise,type Exercise} from "./exerciseDraft";
import {hasGuidance,scoreLines,scoringFor} from "./exerciseScoring";
import {practiceResponse} from "./practiceResponse";
import {Pairing} from "./DraftMicroPreview";

function AnswerButtons({options,picked,onPick,letters=false}:{options:string[];picked:number[];onPick:(index:number)=>void;letters?:boolean}){
  return <div className={"me-pick"+(letters?" me-letters":"")}>{options.map((label,i)=>
    <button key={i} type="button" title={label} aria-pressed={picked.includes(i)} onClick={()=>onPick(i)}>
      {letters?String.fromCharCode(65+i):label}
    </button>)}</div>;
}
function Response({step,answer,reason,query,submitted,compare=false}:{
  step:Exercise;answer:MicroLearningAnswer;reason:string;query:string;submitted:boolean;compare?:boolean
}){
  const config=scoringFor(step);
  const source=compare?{...step,scoring:{...config,standard:"",rules:config.rules.map(r=>({id:r.id,note:""}))},hint:undefined,example:undefined}:step;
  const {score,relevant,response}=practiceResponse(source,answer,reason,submitted,query);
  const lines=scoreLines(step);
  function name(index:number) {
    const line=lines[index];
    if(line.group==="reason")return "理由 "+String.fromCharCode(65+index-2);
    if(line.group==="criterion")return "要点 "+(index+1-(step.exercise?.type==="judgment"?2:0));
    if(step.exercise?.type==="judgment")return "判断";
    if(step.exercise?.type==="pair")return "配对 "+(index+1);
    if(step.interaction?.type==="ordering")return "步骤 "+(index+1);
    return String.fromCharCode(65+index)+" 项";
  }
  const sources=compare?[]:relevant.filter(r=>{
    const rule=config.rules[r.index];
    return (r.omitted?rule.omitted:rule.note)?.trim();
  }).map(r=>name(r.index)+(r.omitted?"漏选指导":"指导"));
  if(!compare&&config.standard.trim())sources.unshift("本题指导");
  const rubric=step.exercise?.type==="scenario"||step.exercise?.type==="judgment"&&"reference" in step.exercise.reason;
  const pending=score?.points===null;
  return <section className="me-response">
    <div className="me-between"><strong><Bot size={17}/>{compare?"AI 自主评价":"AI 回应示例"}</strong>
      {score&&<span className="me-points">{pending?"待复核":<><b>{score.points}</b> / {score.max} 分</>}</span>}</div>
    <p>{response}</p>
    <small className="me-private"><LockKeyhole size={13}/>评价依据 · 仅教师可见</small>
    {!submitted?<p>只回应疑问，不评分。</p>:<>
      {reason.trim()&&<p>学生原话「{reason}」</p>}
      <p>{pending?rubric?"开放作答需对照参考回答和要点复核。":"条件或分值无法直接试算，请复核。":
        rubric?"与参考回答一致。":relevant.map(r=>name(r.index)+(r.omitted?"漏选":"")+" "+Number(r.points?.toFixed(2))+" 分").join("，")+"。"}
        {query.trim()&&"追问不影响得分。"}</p>
    </>}
    <small className="me-sources">{sources.length?"参考了"+sources.join("、"):"按题目与参考答案自主评价"}</small>
  </section>;
}

// Store the simulated selection by row identity, not by letter or answer text.
export function ExerciseEvaluation({step,trial}:{step:Exercise;trial:()=>void}){
  const [phase,setPhase]=useState("after");
  const [compare,toggle]=useState(false);
  const [query,ask]=useState("");
  const cfg=scoringFor(step);
  const [ids,select]=useState<string[]>(()=>[cfg.rules[0]?.id]);
  const [reasonId,pick]=useState(cfg.rules[2]?.id);
  const [text,write]=useState("");
  const [attempt,setAttempt]=useState<{key:string;value:MicroLearningAnswer}>();
  const issue=checkExercise(step);
  const d=step.interaction,x=step.exercise;
  const guide=x?.type==="judgment"?x.reason:x?.type==="scenario"?x:undefined;
  const after=phase==="after";
  const single=d?.type==="choice",multi=d?.type==="multiple-choice";
  const selected=cfg.rules.flatMap((r,i)=>ids.includes(r.id)?[i]:[]);
  const key=JSON.stringify(d??null);
  const answer=single?d.options[selected[0]]??"":multi?selected:attempt&&attempt.key===key?attempt.value:initialAnswer(d);
  const reasonIndex=cfg.rules.findIndex(r=>r.id===reasonId)-2;
  const reason=guide&&"options" in guide?guide.options[reasonIndex]??"":text;
  const ready=(!guide||reason.trim())&&(!d||(Array.isArray(answer)?answer.length>0&&(d.type!=="categorize"||answer.filter(Boolean).length===d.items.length):!!answer));
  const props={step,answer,reason,query,submitted:after};
  return <div className="me-eval">
    <div className="me-between"><small>模拟试评 · 不计成绩</small>
      <Button size="32" variant="ghost" disabled={!!issue} icon={<Eye size={16}/>} onClick={trial}>试做本题</Button></div>
    <SegmentedControl label="试评时机" value={phase} sliding options={[{value:"before",label:"作答前"},{value:"after",label:"提交后"}]} onChange={setPhase}/>
    {issue?<p className="me-issue" role="status">{issue}</p>:<>
      {after&&<>
        {d&&<div className="me-sim"><strong>{single||multi?"模拟学生选择":"模拟学生作答"}</strong>
          {single||multi?<><AnswerButtons options={d.options} picked={selected} letters={!x}
            onPick={i=>{const id=cfg.rules[i].id;select(multi?ids.includes(id)?ids.filter(v=>v!==id):[...ids,id]:[id]);}}/>
            {!x&&<small>{selected.map(i=>d.options[i]).join("、")||"请选择"}</small>}</>:
           d.type==="categorize"?<Pairing key={key} data={d} answer={answer} set={value=>setAttempt({key,value})}/>:
           <NativeInteraction step={step} answer={answer} onAnswer={value=>setAttempt({key,value})} completed={false}/>}
        </div>}
        {guide&&("options" in guide?<div className="me-sim"><strong>模拟学生理由</strong>
          <AnswerButtons options={guide.options} picked={[reasonIndex]} onPick={i=>pick(cfg.rules[i+2].id)}/></div>:
          <label>{d?"模拟学生理由":"模拟学生回答"}<textarea maxLength={500} rows={3} placeholder="输入一份回答，查看评价…" value={text} onChange={e=>write(e.target.value)}/></label>)}
      </>}
      <label>学生追问<input maxLength={180} placeholder="可选，输入学生的疑问…" value={query} onChange={e=>ask(e.target.value)}/></label>
      {after&&!ready?<small>请先完成模拟作答。</small>:<>
        <Response {...props}/>
        {hasGuidance(step)?<>
          <label className="me-compare"><input type="checkbox" checked={compare} onChange={e=>toggle(e.target.checked)}/>对比 AI 自主评价</label>
          {compare?<Response {...props} compare/>:<small>使用同一份作答，暂不参考教师指导。</small>}
        </>:<small>未填写指导，已使用自主评价。</small>}
      </>}
    </>}
    <small>当前为本地模拟，支持常见提示方式和明确分值。复杂条件及开放回答需复核。</small>
  </div>;
}
