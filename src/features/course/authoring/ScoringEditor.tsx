import {useState} from "react";
import {ChevronDown, ChevronUp, Eye, SlidersHorizontal} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import {trialScoring,scoreLines,scoringIssue,type Rule,type Scoring,type ChartKind} from "./exerciseScoring";
import {newId,type Exercise} from "./exerciseDraft";
import "./scoring.css";

export function ScoringEditor({step,edit,trial}:{step:Exercise;edit:(value:Exercise)=>void;trial:()=>void}){
  const [opened,show]=useState(false);
  const lines=scoreLines(step);
  if(!lines.length)return null;
  const d=step.interaction;
  const single=d?.type==="choice"&&!step.exercise;
  const multi=d?.type==="multiple-choice";
  const cfg=step.scoring;
  const initial=()=>({max:single?2:Math.max(1,lines.filter(l=>l.correct).length),standard:"",
    rules:lines.map(()=>({id:newId("rule"),note:""}))});
  function update(patch:Partial<Scoring>){
    edit({...step,scoring:{...(cfg??initial()),...patch}});
  }
  return <>
    <Button icon={<SlidersHorizontal size={16}/>} onClick={()=>show(true)}>评分设置</Button>
    {opened&&<ModalDialog className="ef grading-dialog" aria-label="评分设置" onDismiss={()=>show(false)}>
      <ScoringPanel key={step.id} {...{step,lines,cfg,single,multi,edit,update}}
        close={()=>show(false)} trial={trial}/>
    </ModalDialog>}
  </>;
}
type PanelProps={
  step:Exercise;lines:ReturnType<typeof scoreLines>;cfg?:Scoring;single:boolean;multi:boolean;
  edit:(value:Exercise)=>void;update:(patch:Partial<Scoring>)=>void;close:()=>void;trial:()=>void
};
function ScoringPanel({step,lines,cfg,single,multi,edit,update,close,trial}:PanelProps){
  const [active,select]=useState(0);
  const [series,setSeries]=useState(step.series?.join("，")??"");
  const issue=scoringIssue(step);
  const max=cfg?.max??(single?2:Math.max(1,lines.filter(l=>l.correct).length));
  const compiled=trialScoring(cfg?step:{...step,scoring:{max,standard:"",rules:[]}});
  const format=(n:number|null|undefined)=>n==null?"待复核":Number(n.toFixed(2))+" 分";
  const points=(n:number)=>format(compiled?.rules[n]?.selected);
  function change(patch:Partial<Rule>){
    const rules=cfg?.rules??lines.map(()=>({id:newId("rule"),note:""}));
    update({rules:rules.map((rule,i)=>i===active?{...rule,...patch}:rule)});
  }
  const label=(n:number)=>single||multi?String.fromCharCode(65+n):String(n+1);
  const selected=cfg?.rules[active];
  const rule=lines[active];
  return <>
    <header><Button onClick={close}>返回编辑</Button><h2>评分设置</h2>
      <Button variant="primary" disabled={!!issue} icon={<Eye size={16}/>} onClick={()=>{close();trial();}}>试做本题</Button></header>
    <div className="grading-scroll"><div className="grading-layout">
      <section>
        <label className="grading-max">满分<input type="number" min="1" max="100" value={max||""} onChange={e=>update({max:Number(e.target.value)})}/></label>
        <h2>{step.title}</h2>
        <label>整题评分标准<textarea value={cfg?.standard??""} maxLength={1000} placeholder={multi?"例如，选对一项给 1 分，错选扣 1 分，漏选给 0 分":"例如，答对给 2 分，答错给 0 分"} onChange={e=>update({standard:e.target.value})}/></label>
        <h3>{single||multi?"每个选项的评分说明":"逐项评分说明"}</h3>
        {lines.map((line,n)=><div key={n} className="grading-row" data-active={n===active}>
          <button type="button" aria-expanded={active===n} onClick={()=>select(n)}><b>{label(n)}</b><span>{line.label||"未填写"}</span>
            {line.correct&&(single||multi)&&<small>正确答案</small>}<strong>{points(n)}</strong>
            {n===active?<ChevronUp size={17}/>:<ChevronDown size={17}/>}</button>
          {active===n&&<div>
            <label>{line.group==="criterion"?"满足要点":single||multi?"选中 "+label(n):step.exercise?.type==="judgment"?"选择本项":"本项答对"}时，AI 怎么评分？
              <textarea maxLength={600} value={selected?.note??""} placeholder="例如，能比较数量，给 1 分。提醒关注趋势…" onChange={e=>change({note:e.target.value})}/></label>
            {multi&&line.correct&&<label>漏选时<textarea maxLength={600} value={selected?.omitted??""} placeholder="例如，漏选时扣 1 分…" onChange={e=>change({omitted:e.target.value})}/></label>}
            {single&&<label>学生选中后看到的反馈<input maxLength={140} value={selected?.feedback??""} placeholder="留空沿用答对或答错反馈…" onChange={e=>change({feedback:e.target.value})}/></label>}
            {single&&<label>选项配图<select value={selected?.chart??""} onChange={e=>change({chart:(e.target.value||undefined) as ChartKind|undefined})}>
              <option value="">无</option><option value="bar">柱状图</option><option value="line">折线图</option><option value="ring">环形图</option>
            </select></label>}
          </div>}
        </div>)}
        {single&&cfg?.rules.some(r=>r.chart)&&<label>图表数据<input value={series} placeholder="例如 12，18，15，21，24…" onChange={e=>{
          const value=e.target.value;setSeries(value);
          edit({...step,series:value.trim().split(/[,，\s]+/).map(t=>t?Number(t):NaN)});
        }}/></label>}
        <label>学生可见的助手提示<input maxLength={90} value={step.hint??""} placeholder="写一句启发式问题…" onChange={e=>edit({...step,hint:e.target.value})}/></label>
        <label>助手举例（选填）<input maxLength={180} value={step.example??""} placeholder="换个情境，引导学生自己想…" onChange={e=>edit({...step,example:e.target.value})}/></label>
      </section>
      <aside><h2>试评 <small>预览 · 示例数据</small></h2>
        <div className="grading-points">{lines.map((l,n)=><button type="button" key={n} aria-pressed={n===active} onClick={()=>select(n)}>{label(n)}<b>{points(n)}</b></button>)}</div>
        <div role="status">{issue?<p className="grading-error">{issue}</p>:<>
          <h3>{rule.label||"未填写"}</h3><p>{selected?.note||cfg?.standard||"沿用本题答案。"}</p>
          {multi&&rule.correct&&<p>漏选　{format(compiled?.rules[active]?.missed)}　{selected?.omitted}</p>}
          {single&&<><h3>学生可见反馈</h3><p>{selected?.feedback||(rule.correct?"沿用答对反馈":"沿用答错反馈")}</p></>}
        </>}</div>
        <small>评分说明仅教师可见。示例按「给 1 分」「扣 1 分」等明确分值试算。逐项说明优先，留空沿用整题规则。复杂条件和开放回答待复核。{multi?"默认按正确项均分，错选扣一项，最低 0 分。":""}修改随课程草稿保存。</small>
      </aside>
    </div></div>
  </>;
}
