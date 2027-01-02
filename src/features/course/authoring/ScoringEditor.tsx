import {createContext,useContext,useId,useState,type ReactNode} from "react";
import {Bot,ChevronDown,LockKeyhole} from "lucide-react";
import {scoreLines,scoringFor,scoringIssue,type Rule,type Scoring,type ChartKind} from "./exerciseScoring";
import type {Exercise} from "./exerciseDraft";
import "./scoring.css";

type EditorProps = {step:Exercise;edit:(value:Exercise)=>void};
type Guide = {
  config:Scoring; lines:ReturnType<typeof scoreLines>; step:Exercise;
  active?:string; open:(id?:string)=>void; change:(index:number,patch:Partial<Rule>)=>void;
};
const Context = createContext<Guide|null>(null);
export const useGuidance = ()=>useContext(Context);

export function MaxPoints({step,edit}:EditorProps) {
  const config=scoringFor(step);
  return <label className="me-max">满分<input type="number" min="0.01" max="100" step="0.01" value={config.max||""}
    onChange={e=>edit({...step,scoring:{...config,max:Number(e.target.value)}})}/>分</label>;
}
function Private(){return <small className="me-private"><LockKeyhole size={13}/>仅教师可见</small>;}

export function GuidedRow({index,children,tools}:{index:number;children:ReactNode;tools?:ReactNode}) {
  const ctx=useGuidance();
  const field=useId();
  if(!ctx)return <>{children}{tools}</>;
  const {step,config,lines,active,open,change}=ctx;
  const line=lines[index],rule=config.rules[index];
  if(!line||!rule)return <>{children}{tools}</>;
  const expanded=active===rule.id;
  const multi=step.interaction?.type==="multiple-choice"&&line.correct;
  const written=!!(rule.note.trim()||(multi&&rule.omitted?.trim()));
  const prompt=line.group==="criterion"?"如何评价这个要点？":line.group==="reason"?"学生选择这条理由时，AI 该怎么做？":
    step.exercise?.type==="pair"?"如何评价这组配对？":step.interaction?.type==="ordering"?"这一步的位置该怎么判断？":"学生选这项时，AI 该怎么做？";
  return <>
    <div className="me-answer-line">{children}</div>
    <div className="me-row-tools">
      <button type="button" className="me-guide-toggle" aria-expanded={expanded} aria-controls={expanded?field:undefined}
        data-written={written} onClick={()=>open(expanded?undefined:rule.id)}>
        <Bot size={15}/>{written?"已写指导":"指导 AI"}<ChevronDown size={14}/>
      </button>{tools}
    </div>
    {expanded&&<div className="me-specific" id={field}>
      <div className="me-between"><label htmlFor={field+"-note"}>{prompt}</label><Private/></div>
      <textarea id={field+"-note"} rows={2} maxLength={600} value={rule.note} placeholder="说明给分依据、常见误解或希望 AI 怎样追问…" onChange={e=>change(index,{note:e.target.value})}/>
      {multi&&<label>漏选时<textarea maxLength={600} rows={2} placeholder="漏选时，AI 应怎样评价或提示？" value={rule.omitted??""} onChange={e=>change(index,{omitted:e.target.value})}/></label>}
    </div>}
  </>;
}

function Charts({step,edit}:EditorProps) {
  const ctx=useGuidance()!;
  const enabled=ctx.config.rules.some(r=>r.chart);
  const [draft,setDraft]=useState<{raw:string;values:number[]}>();
  return <details className="me-charts"><summary>选项配图{enabled?" · 已添加":""}</summary>
    <div className="me-grid">{ctx.config.rules.map((r,i)=><label key={r.id}>{String.fromCharCode(65+i)} 项配图
      <select value={r.chart??""} onChange={e=>ctx.change(i,{chart:(e.target.value||undefined) as ChartKind|undefined})}>
        <option value="">无</option><option value="bar">柱状图</option><option value="line">折线图</option><option value="ring">环形图</option>
      </select></label>)}</div>
    {(enabled||step.series)&&<label>图表数据<input value={draft&&step.series===draft.values?draft.raw:step.series?.join("，")??""} placeholder="例如 12，18，15，21，24…" onChange={e=>{
      const raw=e.target.value,values=raw.trim().split(/[,，\s]+/).map(t=>t?Number(t):NaN);
      setDraft({raw,values});edit({...step,series:raw.trim()?values:undefined});
    }}/></label>}
  </details>;
}

export function ScoringEditor({step,edit,children}:EditorProps&{children:ReactNode}){
  const [active,open]=useState<string>();
  const id=useId();
  const config=scoringFor(step);
  const issue=scoringIssue(step);
  const change=(index:number,patch:Partial<Rule>)=>edit({...step,scoring:{...config,
    rules:config.rules.map((rule,i)=>i===index?{...rule,...patch}:rule)}});
  return <Context.Provider value={{config,lines:scoreLines(step),step,active,open,change}}>
    {children}
    {step.interaction?.type==="choice"&&!step.exercise&&<Charts step={step} edit={edit}/>}
    <div className="me-guidance">
      <div className="me-between"><label htmlFor={id}><Bot size={17}/>给 AI 的本题指导 <small>选填</small></label><Private/></div>
      <textarea id={id} maxLength={1000} rows={3} placeholder="告诉 AI 如何判断作答、解释原因，或怎样回应学生的疑问…" value={config.standard}
        onChange={e=>edit({...step,scoring:{...config,standard:e.target.value}})}/>
      <small>留空时，AI 根据题目、参考答案和学生的作答自行讲解与评价。</small>
      {issue&&<p className="me-issue" role="alert">{issue}</p>}
    </div>
  </Context.Provider>;
}
