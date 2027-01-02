import {SegmentedControl} from "@/shared/ui/SegmentedControl";
import {ExerciseEvaluation} from "./ExerciseEvaluation";
import {scoreLines} from "./exerciseScoring";
import {MaxPoints,ScoringEditor} from "./ScoringEditor";
import {useCallback,useLayoutEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {useBeforeUnload,useBlocker,useLocation,useSearchParams} from "react-router-dom";
import {ArrowLeft,ArrowUp,ArrowDown,Check,Copy,Eye,Plus,Undo2,Redo2,Trash2,Settings2,List,ArrowRight,FolderInput} from "lucide-react";
import {DndContext,DragOverlay,PointerSensor,pointerWithin,useSensors,useSensor} from "@dnd-kit/core";
import {ModalDialog} from "@/shared/ui/ModalDialog";
import {Button} from "@/shared/ui/Button";
import {frontendDemo} from "@/shared/api/previewTransport";
import {usePracticePreview} from "../classroom/practicePreviewContext";
import type {MicroLearningPath,MicroUnit} from "@/features/learning/micro/microLearning";
import type {MicroEditorProps} from "./MicroAuthoringEditor";
import {ExerciseFields} from "./ExerciseFields";
import {ExerciseList,ExercisePalette} from "./ExerciseList";
import {ExerciseTrial} from "./DraftMicroPreview";
import {checkExercise,exerciseLabels,labelFor,newExercise,newGroup,newId,placeSteps,changeGroupOrder,pathIssue,type Exercise,type ExerciseKind} from "./exerciseDraft";
import "./exercise.css";

const toggle=(ids:string[],id:string)=>ids.includes(id)?ids.filter(v=>v!==id):[...ids,id];
export default function ExercisePage({initial,exit,trialOnly,paths,onPathsChange,pointTitle,issuedOnly,error,disabled}:MicroEditorProps&{
  initial:()=>MicroLearningPath;exit:()=>void;trialOnly:boolean;
}){
  const extended=!!usePracticePreview()||frontendDemo;
  const [query,route]=useSearchParams();
  const location=useLocation();
  const [path,set]=useState(initial);
  const [saved,remember]=useState(path);
  const dirty=saved!==path;
  const undo=useRef<MicroLearningPath[]>([]),redo=useRef<MicroLearningPath[]>([]);
  const [active,select]=useState(path.units[0]?.steps[0]?.id??"");
  const [group,focusGroup]=useState(path.units[0]?.id??"");
  const [bulk,organize]=useState(false);
  const [checked,check]=useState<string[]>([]);
  const [collapsed,collapse]=useState<string[]>([]);
  const [filter,search]=useState("");
  const [status,notify]=useState("");
  const invalid=useRef(false);
  const [saving,setSaving]=useState(false);
  const writing=useRef(false);
  const [panel,show]=useState("");
  const [goal,target]=useState("");
  const [slot,at]=useState(0);
  const [trial,tryIt]=useState(trialOnly);
  const [rail,setRail]=useState("trial");
  const [one,testOne]=useState(false);
  const [drag,lift]=useState("");
  const sensors=useSensors(useSensor(PointerSensor,{activationConstraint:{distance:6}}));
  const all=path.units.flatMap(g=>g.steps);
  const item=all.find(s=>s.id===active)??all[0];
  const guided=extended&&!!item&&scoreLines(item).length>0;
  const unit=path.units.find(u=>u.steps.includes(item))??path.units.find(u=>u.id===group)??path.units[0];
  const inGroup=unit?.steps.indexOf(item)??-1;
  const position=all.indexOf(item);
  const next=all[position+1];
  const current=path.units.find(u=>u.id===panel);
  const chosen=bulk?checked:item?[item.id]:[];
  const movingTo=path.units.find(u=>u.id===goal);
  const scroll=useRef<HTMLDivElement>(null);
  const right=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{if(scroll.current)scroll.current.scrollTop=0;},[item?.id,bulk]);
  useLayoutEffect(()=>{if(right.current)right.current.scrollTop=0;},[item?.id,rail]);
  useLayoutEffect(()=>{
    if(!invalid.current||!status||!scroll.current)return;
    invalid.current=false;
    const sheet=scroll.current;
    const fields=[...sheet.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>(".me-sheet input,.me-sheet textarea")]
      .filter(f=>!f.closest(".me-feedback,.me-guidance,.me-specific"));
    const empty=fields.find(f=>!f.value.trim());
    const answers=fields.filter((f):f is HTMLInputElement=>f instanceof HTMLInputElement&&(f.type==="radio"||f.type==="checkbox"));
    const unanswered=answers.find(f=>!answers.some(other=>other.name===f.name&&other.checked));
    const field=empty??unanswered??fields[0];
    field?.focus({preventScroll:true});field?.scrollIntoView({block:"nearest"});
  },[status,active]);
  const blocker=useBlocker(({currentLocation,nextLocation})=>{
    if(currentLocation.pathname===nextLocation.pathname){
      if(currentLocation.search===nextLocation.search)return false;
      if(query.get("exercise")==="new"&&new URLSearchParams(nextLocation.search).get("exercise")===path.id)return false;
    }
    return writing.current||(!trialOnly&&(trial||dirty));
  });
  useLayoutEffect(()=>{
    if(blocker.state!=="blocked")return;
    if(trial&&!trialOnly){tryIt(false);blocker.reset();return;}
    if(!saving&&window.confirm("有未保存的编辑。放弃修改并返回？"))blocker.proceed();else blocker.reset();
  },[blocker,saving,trial,trialOnly]);
  useBeforeUnload(useCallback((e:BeforeUnloadEvent)=>{if(dirty||saving){e.preventDefault();e.returnValue=true;}},[dirty,saving]));
  function edit(value:MicroLearningPath){
    if(value===path||writing.current)return;
    undo.current=[...undo.current.slice(-59),path];redo.current=[];set(value);notify("");
  }
  function travel(back:boolean){
    const from=back?undo:redo,to=back?redo:undo;
    const value=from.current.pop();if(!value)return;
    to.current.push(path);set(value);check([]);show("");notify("");
  }
  function choose(id:string){
    select(id);show("");organize(false);check([]);notify("");
    const u=path.units.find(g=>g.steps.some(s=>s.id===id));
    if(u){focusGroup(u.id);collapse(c=>c.filter(k=>k!==u.id));}
  }
  function insert(type:ExerciseKind,dest?:string,index?:number){
    const step=newExercise(type);
    const u=path.units.find(g=>g.id===(dest??group))??unit??newGroup(path.id,0);
    const base=path.units.length?path:{...path,units:[u]};
    edit(placeSteps(base,[],u.id,index??(u===unit?inGroup+1:u.steps.length),[step]));
    choose(step.id);focusGroup(u.id);collapse(c=>c.filter(k=>k!==u.id));search("");
  }
  function updateStep(step:Exercise){
    edit({...path,units:path.units.map(g=>g===unit?{...g,steps:g.steps.map(s=>s===item?step:s)}:g)});
  }
  function updateGroup(value:MicroUnit){
    edit({...path,units:path.units.map(u=>u.id===value.id?value:u)});
  }
  function remove(){
    if(!chosen.length||!window.confirm("移除选中的 "+chosen.length+" 项内容？可在编辑页撤销。"))return;
    edit({...path,units:path.units.map(g=>({...g,steps:g.steps.filter(s=>!chosen.includes(s.id))}))});check([]);
    select(next?.id??all[position-1]?.id??"");
  }
  function copy(){
    const copies=all.filter(s=>chosen.includes(s.id)).map(s=>({...s,id:newId("micro-step"),transition:undefined}));
    if(!copies.length)return;
    const last=copies.length===1&&!bulk?unit:path.units.find(g=>g.steps.some(s=>chosen.includes(s.id)))!;
    const gap=bulk?last.steps.length:inGroup+1;
    edit(placeSteps(path,[],last.id,gap,copies));
    if(!bulk)choose(copies[0].id);else check(copies.map(c=>c.id));
  }
  function move(ids:string[],dest:string,gap:number){
    edit(placeSteps(path,ids,dest,gap));collapse(c=>c.filter(id=>id!==dest));
    focusGroup(dest);select(ids[0]);show("");check([]);search("");
  }
  function validate(complete:boolean){
    const issue=pathIssue(path,complete);
    if(issue){
      organize(false);show(issue.group??(issue.step?"":path.id));
      if(issue.step){choose(issue.step);search("");}
      invalid.current=!!issue.step;notify(issue.message);return false;
    }
    if(path.required&&path.mode==="learn"&&paths.some(p=>p.id!==path.id&&p.knowledgeId===path.knowledgeId&&p.mode==="learn"&&p.required&&p.status!=="archived")){
      show(path.id);notify("此学习点已有必修练习，请改为选修。");return false;
    }
    return true;
  }
  async function save(){
    if(writing.current||disabled||!validate(false))return;
    writing.current=true;setSaving(true);
    try{
      const existing=paths.some(p=>p.id===path.id);
      if(await onPathsChange(existing?paths.map(p=>p.id===path.id?path:p):[...paths,path])===false){
        notify("保存失败，编辑内容已保留。");return;
      }
      remember(path);notify("草稿已保存");
      if(!existing){const p=new URLSearchParams(query);p.set("exercise",path.id);route(p,{replace:true,state:{...location.state,newExerciseId:path.id},preventScrollReset:true});}
    }catch{notify("保存失败，编辑内容已保留。");}
    finally{writing.current=false;setSaving(false);}
  }
  function dismiss(){
    if(saving)return;
    if(drag)return;
    if(panel)show("");else if(bulk){organize(false);check([]);}else exit();
  }
  const dragStep=all.find(s=>s.id===drag);
  const pickMove=()=>{target(unit.id);at(0);show("move");};
  const actions=<div className="me-actions">
    <Button size="32" disabled={!chosen.length} variant="ghost" icon={<FolderInput size={16}/>} onClick={pickMove}>移至</Button>
    <Button size="32" disabled={!chosen.length} variant="ghost" icon={<Copy size={16}/>} onClick={copy}>复制</Button>
    <Button size="32" disabled={!chosen.length} variant="icon" aria-label="移除题目" icon={<Trash2 size={16}/>} onClick={remove}/>
  </div>;
  if(trialOnly)return <ExerciseTrial path={path} back={exit}/>;
  return createPortal(<ModalDialog className="ef me-page" aria-label="微学习编辑器" onDismiss={dismiss} onKeyDown={e=>{if(e.key==="Escape"&&drag)e.preventDefault();}}>
    <header className="me-head">
      <Button icon={<ArrowLeft size={17}/>} disabled={saving} onClick={exit}><span className="me-desktop">返回课程树</span><span className="me-mobile">返回</span></Button>
      <div className="me-title"><small>{pointTitle}　/　微学习</small>
        <input aria-label="练习名称" value={path.title} onFocus={e=>e.target.select()} onChange={e=>edit({...path,title:e.target.value})}/></div>
      <div className="me-end me-actions"><small className="me-desktop">{dirty?"未保存":"课程草稿"}</small>
        <Button variant="icon" className="me-desktop" disabled={!undo.current.length||saving} aria-label="撤销编辑" icon={<Undo2 size={17}/>} onClick={()=>travel(true)}/>
        <Button variant="icon" className="me-desktop" disabled={!redo.current.length||saving} aria-label="重做编辑" icon={<Redo2 size={17}/>} onClick={()=>travel(false)}/>
        <Button icon={<Eye size={16}/>} disabled={saving} onClick={()=>{if(validate(true)){testOne(false);tryIt(true);}}}>试做</Button>
        <Button className="me-desktop" variant="primary" icon={<Check size={16}/>} disabled={saving||disabled||!dirty} onClick={()=>void save()}>保存草稿</Button>
      </div>
    </header>
    {(status||error)&&<div className="me-status" role="status">{status} {error}</div>}
    <fieldset disabled={saving} className="me-frame">
    <DndContext sensors={sensors} collisionDetection={pointerWithin}
      onDragStart={e=>lift(String(e.active.id))} onDragCancel={()=>lift("")}
      onDragEnd={({active,over})=>{
        lift("");const dest=over?.data.current;
        if(!dest)return;
        const id=String(active.id);
        if(id.startsWith("add:"))insert(id.slice(4) as ExerciseKind,dest.group,dest.index);
        else move(checked.includes(id)?checked:[id],dest.group,dest.index);
      }}>
      <div data-guided={guided} className={"me-work"+(bulk?" me-bulk":"")} data-panel={panel}>
        <aside className="me-outline">
          {bulk&&<div className="me-between"><strong>已选 {checked.length} 项</strong>{actions}</div>}
          <ExerciseList path={path} active={item?.id} choose={choose} bulk={bulk} toggle={()=>{organize(!bulk);check([]);show("");}}
            query={filter} search={search} checked={checked} check={id=>check(toggle(checked,id))} collapsed={collapsed}
            fold={id=>collapse(toggle(collapsed,id))} settings={show} addGroup={()=>{
              const u=newGroup(path.id,path.units.length);edit({...path,units:[...path.units,u]});focusGroup(u.id);show(u.id);
            }}/>
        </aside>
        {!bulk&&<><div className="me-scroll" ref={scroll}>
          <div className="me-line me-mobile"><Button size="32" icon={<List size={16}/>} onClick={()=>show("list")}>目录</Button>
            <Button size="32" variant="icon" disabled={!undo.current.length} aria-label="撤销" icon={<Undo2 size={16}/>} onClick={()=>travel(true)}/>
            <Button size="32" variant="icon" disabled={!redo.current.length} aria-label="重做" icon={<Redo2 size={16}/>} onClick={()=>travel(false)}/></div>
          <div className="me-paper">
            <div className="me-between">
              <Button size="32" variant="ghost" icon={<Settings2 size={16}/>} onClick={()=>show(unit?.id??path.id)}>{unit?.title||"整套设置"}</Button>
              <div className="me-actions"><Button variant="ghost" size="32" disabled={position<=0} onClick={()=>choose(all[position-1].id)}>上一题</Button>
              <Button variant="ghost" size="32" disabled={!next} onClick={()=>choose(next.id)}>下一题</Button></div>
            </div>
            {item?<article className="me-sheet">
              <div className="me-between"><h2>第 {position+1} 题　<small>{labelFor(item)}</small></h2>{guided&&<MaxPoints step={item} edit={updateStep}/>}{actions}</div>
              <label className="me-caption">目录名称<input value={item.title} onChange={e=>updateStep({...item,title:e.target.value})}/></label>
              {guided?<ScoringEditor key={item.id} step={item} edit={updateStep}>
                <ExerciseFields step={item} onChange={updateStep}/>
              </ScoringEditor>:<ExerciseFields key={item.id} step={item} onChange={updateStep}/>}
            </article>:<div className="me-sheet me-empty"><h2>从第一道题开始</h2><p>选一种题型，写下题目并设置答案。</p>
              <Button icon={<Plus size={16}/>} onClick={()=>insert("choice")}>添加单选题</Button></div>}
            {next&&<Button variant="ghost" icon={<ArrowRight size={16}/>} onClick={()=>choose(next.id)}>下一题　{next.title}</Button>}
          </div>
        </div><aside className="me-right" ref={right}>
          {guided&&<SegmentedControl label="编辑工具" value={rail} sliding options={[{value:"trial",label:"试评本题"},{value:"bank",label:"添加题目"}]} onChange={setRail}/>}
          {guided&&<div hidden={rail!=="trial"}><ExerciseEvaluation key={item.id} step={item} trial={()=>{testOne(true);tryIt(true);}}/></div>}
          {(!guided||rail==="bank")&&<ExercisePalette extended={extended} add={t=>insert(t)}/>}
        </aside></>}
      </div>
      <DragOverlay dropAnimation={null}>{drag&&<div className="me-float">{dragStep?.title??exerciseLabels[drag.slice(4) as ExerciseKind]}</div>}</DragOverlay>
    </DndContext>
    </fieldset>
    <div className="me-dock me-mobile">{panel==="list"||panel==="bank"?<Button onClick={()=>show("")}>{panel==="bank"&&guided?"回到本题":"返回编辑"}</Button>:bulk?<Button onClick={()=>{organize(false);check([]);}}>完成整理</Button>:<>{guided&&<Button onClick={()=>{setRail("trial");show("bank");}}>试评</Button>}
      <Button icon={<Plus size={16}/>} onClick={()=>{setRail("bank");show("bank");}}>添加题目</Button></>}
      <Button variant="primary" disabled={saving||disabled||!dirty} onClick={()=>void save()}>保存草稿</Button></div>
    {(panel==="move"||current||panel===path.id)&&<ModalDialog className="me-settings" onDismiss={()=>show("")} aria-label="调整练习">
      {panel==="move"?<><h2>移至分组</h2><label>目标分组<select aria-label="目标分组" value={goal} onChange={e=>{target(e.target.value);at(0);}}>{path.units.map(u=><option key={u.id} value={u.id}>{u.title}</option>)}</select></label>
        <label>插入位置<select aria-label="插入位置" value={slot} onChange={e=>at(+e.target.value)}>{movingTo?.steps.map((s,n)=><option key={s.id} value={n}>第 {n+1} 题之前 · {s.title}</option>)}<option value={movingTo?.steps.length}>末尾</option></select></label>
        <Button variant="primary" onClick={()=>move(chosen,goal,slot)}>确认移动</Button></>:
      <Settings value={current??path} change={v=>"steps" in v?updateGroup(v):edit(v)} issuedOnly={issuedOnly}>
        {current&&<div className="me-actions"><Button disabled={!current.position} icon={<ArrowUp size={15}/>} onClick={()=>edit(changeGroupOrder(path,current.position,current.position-1))}>上移</Button>
          <Button disabled={current.position===path.units.length-1} icon={<ArrowDown size={15}/>} onClick={()=>edit(changeGroupOrder(path,current.position,current.position+1))}>下移</Button>
          <Button variant="ghost" onClick={()=>{
            if(current.steps.length&&!window.confirm("移除分组和其中的所有题目？"))return;
            edit({...path,units:path.units.filter(g=>g!==current).map((u,position)=>({...u,position}))});show("");check([]);
          }}>删除组</Button></div>}
      </Settings>}
      {status&&<small>{status}</small>}
      <Button onClick={()=>show("")}>{panel==="move"?"取消":"完成"}</Button>
    </ModalDialog>}
    {trial&&<ExerciseTrial path={one&&item?{...path,units:[{...unit,steps:[item]}]}:path} back={()=>tryIt(false)}/>}
  </ModalDialog>,document.body);
}
function Settings({value,change,issuedOnly,children}:{value:MicroUnit|MicroLearningPath;change:(v:MicroUnit|MicroLearningPath)=>void;issuedOnly?:boolean;children:React.ReactNode}){
  return <><h2>{"steps" in value?"分组设置":"整套设置"}</h2>
    <label>名称<input value={value.title} onChange={e=>change({...value,title:e.target.value})}/></label>
    <label>学习说明（可选）<textarea value={value.description??""} onChange={e=>change({...value,description:e.target.value})}/></label>
    <label>预计用时（分钟）<input type="number" min={1} value={value.estimatedMinutes||""} onChange={e=>change({...value,estimatedMinutes:Math.max(0,Math.round(+e.target.value))})}/></label>
    {!issuedOnly&&"mode" in value&&<label>用途<select value={value.mode} onChange={e=>change({...value,mode:e.target.value as MicroLearningPath["mode"]})}>
      <option value="learn">学习</option><option value="review">复习</option><option value="apply">应用</option><option value="transfer">迁移</option>
    </select></label>}
    <label><input type="checkbox" checked={value.required} onChange={e=>change({...value,required:e.target.checked})}/> 必修</label>{children}
  </>;
}
