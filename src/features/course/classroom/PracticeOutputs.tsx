import {PracticeConfirmDialog} from "../practice/PracticeConfirmDialog";
import {ApiRequestError} from "@/shared/api/apiClient";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {Link,useLocation} from "react-router-dom";
import {bindRun,type RunBinding} from "../learningPoints/runBinding";
import {deliveryActions,startDelivery} from "./practiceCommands";
import {OutputComparison,type OutputChange} from "./OutputComparison";
import {usePendingOutputs,type PendingOutput} from "./usePendingOutputs";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {PracticeActions} from "./PracticeActions";
import {usePracticePreview} from "./practicePreviewContext";
import {BookmarkCheck,BookmarkPlus,RefreshCw,FileText,ChevronRight,ChevronDown,SquarePen,Bookmark} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {resolveRunSources} from "../learningPoints/runSources";
import {candidates,fieldSchema,inputOperation,matchesSource,selfPort,submissionReferences,type OutputDeclaration,type OutputReference} from "../learningPoints/outputContract";
import {workflowCopyId,readOutputSnapshot,selfInputSnapshot,type OutputSnapshot,type OutputVersion} from "../learningPoints/outputSnapshot";
import {sameInput,type PracticeRun,type PracticeTask} from "./model";
import {classRequest,useClassData} from "./client";
import {outputParams,type OutputContext,type SelectedOutputs,type usePracticeInputs} from "./usePracticeInputs";
import {freezeWork} from "./WorkPreview";
import {inputName,outputName,outputText,type OutputSources} from "./outputPresentation";
import "./practiceResponse.css";
import {taskChoiceTitles} from "./labels";

type TraceRow={id:string;title:string;version:number;source_id:string|null;input:string|null;basis:string|null};
// A local pointer only. The authorized list must still contain this version.
export type SavedAnswer = {id:string;output:string;sources:Record<string,string>};
export type SaveWithAnswer={name:string;save:()=>Promise<void>};
type Props = {
  desk?: {
    render(panel?:ReactNode, controls?:ReactNode, pending?:boolean,prior?:ReactNode,option?:SaveWithAnswer):ReactNode;
    open():void;
    returnAfterSave?():void;
    viewingMaterials?:boolean;
    validate():boolean;
    busy:boolean;
    saved?:SavedAnswer[];
    remember(record:SavedAnswer):void;
  };
  sources?:OutputSources;
  onMissingAnswer?():void;
  courseRevision?:string;
  owner:string;d:OutputContext;answer?:string;workflowId?:string;runs?:PracticeRun[];
  linked?:ReturnType<typeof usePracticeInputs>;
  onSelect?:(input:string,version:OutputVersion,body:OutputSnapshot)=>void|false|Promise<void|false>;
};

export function AnswerReferenceAlerts({missing,sources,append}:{
  missing:[string,SelectedOutputs[string]][];
  sources?:OutputSources;
  append(text:string):void;
}) {
  return <>{missing.map(([input,item])=><p role="alert" key={input}>
    {outputName(item.version,sources)} · v{item.version.version} 的原文已不在回答中。
    <button type="button" onClick={()=>append(String(item.body.value))}>追加原文并保留回答</button>
  </p>)}</>;
}

export function PracticeOutputs(props:Props) {
  const {owner,d}=props;
  if(!d.task.outputContract || d.blocked) return props.desk?.render() ?? null;
  return <OutputPanel key={JSON.stringify([owner,d.id,d.releaseId,deliveryActions(d).viewOnly])} {...props}/>;
}

function SourceLink({to,title,name,deliveryId}:{to:string;title:string;name?:string;deliveryId?:string}) {
  const location=useLocation();
  return <Link className="cw-action-row" to={to} state={{returnTo:location.pathname+location.search+location.hash,
    returnState:location.state,materialSource:deliveryId}}>
    <FileText size={18} aria-hidden/>
    <span>{name || title}<small>{name?"去「"+title+"」保存这份材料":"打开任务并保存所需材料"}</small></span>
    <ChevronRight size={16} aria-hidden/>
  </Link>;
}

function SourceLinks({d,sources,courseRevision,link}:Pick<Props,"d"|"sources"|"courseRevision"> & {link:OutputReference}) {
  const titles=taskChoiceTitles(sources??[]);
  const targets=candidates(link).flatMap(({taskId,outputId})=>{
    const source=sources?.find(item=>item.id===taskId);
    if(!source || taskId===d.task.id)return [];
    const to=d.platform
      ? courseRevision && practiceDestination({kind:"platform",courseId:d.task.courseId,assignmentId:taskId,revision:courseRevision})
      : source.deliveryId && practiceDestination({kind:"class",deliveryId:source.deliveryId});
    return to?[{to,deliveryId:source.deliveryId,title:titles.get(source.id)??source.title,outputId,name:source.outputContract?.outputs.find(item=>item.id===outputId)?.name}]:[];
  });
  if(!targets.length)return <p>当前版本没有可打开的来源实践，请核对任务位置。</p>;
  return <ul className="cw-sources">{targets.map(target=>
    <li key={JSON.stringify([target.to,target.outputId])}><SourceLink {...target}/></li>)}</ul>;
}

function OutputPanel({owner,d,sources=d.outputSources,courseRevision,answer,workflowId,runs=[],onSelect,linked,onMissingAnswer,desk}:Props) {
  const sample=usePracticePreview();
  const {task,releaseId}=d;
  const contract=task.outputContract!;
  const retry=usePendingOutputs(owner,d.id,releaseId);
  const scope=outputParams(d.id,releaseId,d.platform);
  const [generation,refresh]=useState(0);
  const versions=useClassData<{outputs:OutputVersion[]}>("outputs",scope,generation,true,owner);
  const [runId,chooseRun]=useState("");
  const run=runs.find(r=>r.runId===runId) ?? runs[0];
  const changedInputs=(item:PracticeRun)=>!!linked && !sameInput(item.outputInputs??{},linked.inputs??{});
  const [pending,lock]=useState(false);
  const [message,report]=useState("");
  const [error,fail]=useState("");
  const [preview,show]=useState<{run?:RunBinding;body:OutputSnapshot;sources?:Record<string,string>;sourceVersions?:Record<string,number>;trace?:TraceRow[];version?:OutputVersion;output?:OutputDeclaration;requestId?:string}>();
  const [change,compare]=useState<OutputChange>();
  const [removing,setRemoving]=useState<OutputVersion | PendingOutput>();
  const unavailable=linked?.unavailable;
  const readOnly=deliveryActions(d).viewOnly;
  const viewer=useRef<HTMLElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  // Reading the pinned snapshot may overlap further edits in the answer form.
  // Apply it to the latest committed draft in this release, never a stale one.
  const selectInput=useRef(onSelect);
  useLayoutEffect(()=>{
    selectInput.current=onSelect;
    return ()=>{selectInput.current=undefined;};
  },[onSelect]);
  useLayoutEffect(()=>{
    if(!preview)return;
    viewer.current?.focus({preventScroll:true});
    viewer.current?.scrollIntoView?.({block:"nearest"});
  },[preview]);
  function closePreview(){
    show(undefined);
    opener.current?.focus();
  }
  useEffect(()=>{
    if(!unavailable)return;
    setRemoving(undefined);show(undefined);compare(undefined);refresh(x=>x+1);
  },[unavailable]);
  const mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;};
  },[]);
  const active=useRef(false);
  async function perform(action:()=>Promise<void>) {
    if(active.current) return;
    active.current=true;lock(true);fail("");report("");
    try {await action();}
    catch(e){fail(e instanceof Error ? e.message : "成果操作未成功，请重试。");}
    finally{active.current=false;lock(false);}
  }

  // Check what this operation actually consumes. In particular a saved run
  // retains the inputs used at launch even after the current picker changes.
  function outputUse(output:OutputDeclaration) {
    const definition=output.type==="workflow";
    const sources=task.mode!=="instruction" && !definition ? run?.outputInputs??{} :
      Object.fromEntries(Object.entries(linked?.selected??{}).flatMap(([input,selection])=>{
        const id=selection.version.id;
        const consumed=definition ? workflowId===workflowCopyId(d.id,id) :
          selection.body.type==="text" && answer?.includes(String(selection.body.value));
        return consumed ? [[input,id]] : [];
      }));
    return {sources,...inputOperation(submissionReferences(contract.references,definition?"definition":undefined),sources)};
  }

  async function prepare(output:OutputDeclaration,confirmedAnswer=false) {
    show(undefined);
    const generatedAt=new Date().toISOString();
    let raw:unknown;
    if(output.type==="workflow") {
      if(!workflowId) throw Error("请先选择工作流。");
      raw={type:output.type,generatedAt,value:await freezeWork(task,workflowId)};
    } else if(task.mode==="instruction") {
      if(!answer) throw Error("请先填写回答。");
      raw={type:output.type,generatedAt,value:answer};
    } else {
      if(!run || !run.output || typeof run.output!=="object" || Array.isArray(run.output) ||
        !Object.prototype.hasOwnProperty.call(run.output,output.field)) throw Error("请先选择包含该字段的真实运行。");
      raw={type:output.type,value:run.output[output.field],runId:run.runId,caseId:run.caseId,generatedAt:run.finishedAt};
    }
    const {allowed,sources}=outputUse(output);
    if(!allowed)throw Error("请先核对并使用该成果所需的输入版本。");
    const body=readOutputSnapshot(task,output.id,raw);
    if(body.runId && run) {
      const links=await resolveRunSources(run,contract.references,async snapshot=>{
        const result=await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot});
        return result.outputs.find(item=>item.id===snapshot);
      },d.id);
      const execution=await bindRun(run,links.sources);
      if(mounted.current) show({output,body,run:execution,sources:links.sources,sourceVersions:links.versions,requestId:crypto.randomUUID()});
      return;
    }
    if(linked)await linked.verifySources(sources,workflowId);
    if(!mounted.current)return;
    const prepared={output,body,sources,requestId:crypto.randomUUID()};
    if(confirmedAnswer)await save(prepared);
    else show(prepared);
  }
  function resume(item:PendingOutput) {
    const output=contract.outputs.find(o=>o.id===item.outputId);
    if(!output)throw Error("此输出已不再可用，请核对任务版本。");
    const body=readOutputSnapshot(task,output.id,item.body);
    if(body.runId) chooseRun(body.runId);
    show({output,body,run:item.run,requestId:item.requestId,sources:item.sources,sourceVersions:item.sourceVersions});
  }
  async function save(previewToSave=preview) {
    const preview=previewToSave;
    if(!preview?.output || !preview.requestId) return;
    await retry.change(preview.requestId,{requestId:preview.requestId,outputId:preview.output.id,
      body:preview.body,run:preview.run,sources:preview.sources??{},sourceVersions:preview.sourceVersions});
    if(!d.started&&!d.platform) await startDelivery(d);
    const receipt=await classRequest<{id:string}>("save-output",scope,{releaseId,requestId:preview.requestId,
      outputId:preview.output.id,body:preview.body,run:preview.run,sources:preview.sources,confirmed:true});
    if(mounted.current && desk && receipt?.id && preview.body.value===answer){
      desk.remember({id:receipt.id,output:preview.output.id,sources:preview.sources??{}});
    }
    await retry.change(preview.requestId);
    versions.reload();show(undefined);report(d.platform?"已保存到本课程的个人空间。":"成果版本已保存到本课程的个人空间。本次保存不提交作业。");
  }
  async function read(version:OutputVersion) {
    const result=await classRequest<{outputs:OutputVersion[];trace?:TraceRow[]}>("outputs",{...scope,snapshot:version.id}).catch(error=>{
      if(mounted.current && error instanceof ApiRequestError && (error.status===403 || error.status===404))
        linked?.expire(version.id);
      throw error;
    });
    const row=result.outputs.find(o=>o.id===version.id && o.digest===version.digest);
    if (!row?.body) throw Error("该版本已失效，请重新选择。");
    return {body:row.body,trace:result.trace};
  }
  async function selectVersion(input:string,item:OutputVersion) {
    compare(undefined);
    const {body}=await read(item);
    if(desk && !d.started && !d.platform && selectInput.current)await startDelivery(d);
    const select=selectInput.current;
    if (!mounted.current || !select) return;
    if(await select(input,item,body)===false)return;
    if(!desk)report("已选用第 "+item.version+" 版，后续新版本不会自动替换。");
  }
  function row(item:OutputVersion,input?:string) {
    const selected=input && linked && Object.prototype.hasOwnProperty.call(linked.selected,input)
      ? linked.selected[input].version : undefined;
    const replacing=selected && selected.id!==item.id;
    const reviewing=change && selected && change.input===input && change.current.version.id===selected.id &&
      change.current.version.digest===selected.digest &&
      change.candidate.version.id===item.id && change.candidate.version.digest===item.digest;
    const revoke=!readOnly && (!input || item.output_id===selfPort(input)) && <button type="button"
      className="cw-destructive" disabled={pending} onClick={()=>{fail("");setRemoving(item);}}>撤销版本</button>;
    return <div key={item.id} className="cw-output-version">
      <button type="button" disabled={pending} onClick={event=>{
        opener.current=event.currentTarget;
        void perform(async()=>{show(undefined);show({version:item,...await read(item)});});
      }}>{desk ? <>第 {item.version} 版 <small>{new Date(item.created_at).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}</small></> :
        <>查看 v{item.version} · {new Date(item.created_at).toLocaleString()}</>}</button>
      {input && onSelect && !readOnly && (!desk || selected?.id!==item.id) && <button type="button" disabled={pending} onClick={()=>void perform(async()=>{
        if(!replacing) return selectVersion(input,item);
        compare(undefined);
        const [current,candidate]=await Promise.all([
          read(selected).catch(()=>{throw Error("原引用暂不可读，请重试或取消原引用后重新选择。");}),
          read(item),
        ]);
        compare({input,current:{version:selected,body:current.body},candidate:{version:item,body:candidate.body}});
      })}>{replacing ? "对比 v"+selected.version+" 与 v"+item.version : "选用此版"}</button>}
      {input && onSelect && !readOnly && reviewing && <OutputComparison sources={sources} task={task} change={change} pending={pending}
        cancel={()=>compare(undefined)} confirm={()=>void perform(()=>selectVersion(input,item))}/>}
      {revoke && (desk ? <PracticeActions label={"第 "+item.version+" 版更多操作"} disabled={pending}>{revoke}</PracticeActions> : revoke)}
      {preview?.version?.id===item.id && previewPanel}
    </div>;
  }
  // A queued snapshot can outlive its local practice run. Never label it as the first remaining run.
  const savingRun=preview?.output && preview.body.runId ? preview.body : undefined;
  const missingRun=savingRun && !runs.some(r=>r.runId===savingRun.runId);
  function caseName(id?:string) {
    return task.cases?.find(c=>c.id===id)?.name;
  }
  const list=versions.data?.outputs.filter(item=>item.id!==unavailable) ?? [];
  // A different browser cannot know whether a private run exists elsewhere.
  // Explain how to recover it without uploading draft metadata or inferring a loss.
  const missingLocal=!readOnly && d.started && contract.outputs.some(output=>
    !retry.items.some(item=>item.outputId===output.id) &&
    !list.some(item=>item.delivery_id===d.id && item.output_id===output.id) &&
    (output.type==="workflow" ? !workflowId : task.mode==="instruction" ? !answer :
      !runs.some(item=>item.output && Object.prototype.hasOwnProperty.call(item.output,output.field))));
  const missingSource=!readOnly && contract.references.some(link=>!link.allowSelf && !Object.prototype.hasOwnProperty.call(linked?.selected??{},link.input) && !list.some(item=>
    matchesSource(link,item,d.id)));
  const previewPanel=preview && <section ref={viewer} tabIndex={-1} className="cw-output-preview" aria-label="成果预览">
      <h3>{preview.output?.name ?? (desk ? "已存内容 · 第 "+preview.version?.version+" 版" : "已保存成果 v"+preview.version?.version)}</h3>
      {savingRun && <p>来源案例 · {caseName(savingRun.caseId)} · {new Date(savingRun.generatedAt).toLocaleString()}
        {missingRun && " · 本机练习记录已移除，确认后将保存上次选定的内容。"}</p>}
      <pre className="cw-answer-text">{outputText(preview.body.value)}</pre>
      {preview.sources && Object.keys(preview.sources).length>0 && <p>同时记录来源字段 · {Object.keys(preview.sources).map(key=>preview.sourceVersions?.[key] ? key+" · v"+preview.sourceVersions[key] : key).join("、")}</p>}
      {preview.trace && (!desk || !!preview.trace.length) && <OutputHistory trace={preview.trace}/>}
      {preview.output && <><p>确认后将此版本保存到本课程的个人空间。请先检查内容，不要包含密码或私密数据。</p>
        <button type="button" disabled={pending} onClick={()=>void perform(save)}>确认保存到云端</button></>}
      <button type="button" disabled={pending} onClick={closePreview}>关闭预览</button>
    </section>;
  function saveButton(output:OutputDeclaration) {
    const use=outputUse(output);
    const match=desk?.saved?.find(item=>item.output===output.id && sameInput(item.sources,use.sources));
    const version=match && list.find(item=>item.id===match.id && item.delivery_id===d.id && item.output_id===output.id);
    const queued=desk && retry.items.some(item=>item.outputId===output.id);
    const open=(event:React.MouseEvent<HTMLButtonElement>)=>{
      if(queued){desk?.open();return;}
      opener.current=event.currentTarget;
      if(version){
        desk?.open();
        void perform(async()=>show({version,...await read(version)}));
        return;
      }
      if(!answer && task.mode==="instruction" && onMissingAnswer){onMissingAnswer();return;}
      if(desk && !desk.validate())return;
      void perform(()=>prepare(output));
    };
    if(!desk)return <button type="button" disabled={pending || !use.allowed} onClick={open}>预览并保存 · {output.name}</button>;
    const Icon=version?BookmarkCheck:BookmarkPlus;
    return <Button key={output.id} variant="secondary" className="cw-desk-save" aria-live="polite" disabled={pending || desk.busy || (!queued && !version && (!use.allowed || !!match && (!versions.data || versions.checking)))}
      icon={<Icon size={19} aria-hidden/>} onClick={open}>
      <span>{queued?"核对保存结果":version?"查看第 "+version.version+" 版":"存为"+output.name}
        {(queued || version) && <small>{queued?output.name:d.platform?"已保存":"已保存，作业未交"}</small>}
      </span>
    </Button>;
  }
  const panel=<section tabIndex={-1} className="cw-card cw-practice-outputs" aria-label="个人成果版本">
    {removing && <PracticeConfirmDialog native title={"version" in removing ? "撤销成果版本" : "移除本机记录"}
      kicker={task.title} cancelLabel="取消" confirmLabel={"version" in removing ? "确认撤销" : "确认移除"}
      busy={pending} onCancel={()=>setRemoving(undefined)}
      onConfirm={()=>void perform(async()=>{
        if("version" in removing){
          await classRequest("revoke-output",scope,{releaseId,snapshot:removing.id});
          versions.reload();show(undefined);
        } else {
          await retry.change(removing.requestId);
          if(preview?.requestId===removing.requestId)show(undefined);
        }
        setRemoving(undefined);
      })}>
      {"version" in removing ? <>
        <p>{contract.outputs.find(o=>o.id===removing.output_id)?.name??"个人输入"} v{removing.version}</p>
        <p>撤销后，后续实践不能再选用这一版本。{!d.platform && "已提交的记录会保留。"}</p>
      </> : <>
        <p>{contract.outputs.find(o=>o.id===removing.outputId)?.name} · {new Date(removing.body.generatedAt).toLocaleString()}</p>
        <p>未同步的内容可能丢失，云端已保存的版本会保留。</p>
      </>}
      {error && <p role="alert">{error}</p>}
    </PracticeConfirmDialog>}
    {readOnly && d.latest && !!contract.references.length && <p>本次交件的引用可在提交详情中核对。修改个人版本不会改变已交内容。</p>}
    {!!((!readOnly && contract.references.length) || contract.outputs.length) && <header className="cw-material-head">
      {desk && <h3>{!readOnly && contract.references.length?"需要的材料":"已存内容"}</h3>}
      <Button size="32" variant={desk?"icon":"ghost"} aria-label={desk?"刷新可用材料":"刷新成果版本"}
      title={desk?"刷新可用材料":"刷新成果版本"} icon={<RefreshCw size={14} aria-hidden/>} disabled={pending || (!versions.data && !versions.error)} onClick={()=>{
      compare(undefined);
      if(preview?.version) show(undefined);
      fail("");report("");
      refresh(value=>value+1);
    }}>{!desk && "刷新成果版本"}</Button></header>}
    {!versions.data && !versions.error && <p role="status">正在读取成果版本…</p>}
    {!sample && versions.data && (missingLocal || missingSource) && <p>
      若有仅保存在其他设备上的成果，请在原设备确认并保存到云端，再刷新成果版本。
    </p>}
    {!readOnly && retry.warning && <p role="alert">{retry.warning}</p>}
    {!readOnly && retry.items.length>0 && <section aria-label="待确认同步结果">
      <h3>待确认同步结果</h3>
      <p>本机有待恢复的保存请求。请核对后重试，已保存的版本不会重复创建。</p>
      {retry.items.map(item=><div key={item.requestId}>
        <span>{contract.outputs.find(o=>o.id===item.outputId)?.name}{item.body.caseId && <> · {caseName(item.body.caseId)}</>} · {new Date(item.body.generatedAt).toLocaleString()}</span>
        <button type="button" disabled={pending} onClick={event=>{opener.current=event.currentTarget;void perform(async()=>resume(item));}}>核对并重试</button>
        <button type="button" disabled={pending} onClick={()=>{fail("");setRemoving(item);}}>移除本机记录</button>
      </div>)}
    </section>}
    {!readOnly && contract.references.map(link=>{
      const items=list.filter(o=>matchesSource(link,o,d.id));
      const selected=!readOnly && linked && Object.prototype.hasOwnProperty.call(linked.selected,link.input)
        ? linked.selected[link.input].version : undefined;
      const unavailable=selected && versions.data && !items.some(item=>item.id===selected.id && item.digest===selected.digest);
      const manual=link.allowSelf && link.input!=="workflow" && !!onSelect;
      return <div key={link.input} className="cw-reference">
        {(!desk || contract.references.length>1) && <h3>{inputName(link.input,task)} · {link.required?"必需":"可选"}</h3>}
        {versions.data && !selected && !items.length && <p>{link.required
          ? manual?"请选择一种方式补充材料。":"请先在来源任务中保存所需材料。"
          : "这份材料为可选项，可以跳过。"}</p>}
        <div className="cw-material-options">
        {versions.data && !versions.checking && link.required && !items.length && (!selected || unavailable) &&
          <SourceLinks d={d} sources={sources} courseRevision={courseRevision} link={link}/>}
        {manual && <ProvideInput platform={d.platform} task={task} name={link.input} pending={pending}
          save={(body,requestId,done)=>void perform(async()=>{
            if(!d.started&&!d.platform)await startDelivery(d);
            await classRequest("save-input",scope,{releaseId,input:link.input,requestId,body,confirmed:true});
            done();versions.reload();report("已保存自行提供的版本，请核对后选用。");
          })}/>}
        </div>
        {unavailable && <p role="alert">原引用 v{selected.version} 已不在可用版本中，请取消引用后重新选择。</p>}
        {linked && selected && <p className="cw-reference-choice">{desk?<strong>{outputName(selected,sources)}</strong>:<>已选 {outputName(selected,sources)} · 第 {selected.version} 版</>}
          {onSelect && <button type="button" disabled={pending} onClick={()=>{compare(undefined);linked.clear(link.input);report("");fail("");show(undefined);}}>{desk?"取消选用":"取消引用"}</button>}</p>}
        {items.map(o=><div key={o.id}>
          {(!desk || selected?.id!==o.id) && <strong>{outputName(o,sources)}</strong>}
          {row(o,link.input)}
        </div>)}
      </div>;
    })}
    {!desk && !!contract.outputs.length && <h3>个人成果版本</h3>}
    {!readOnly && runs.length>0 && contract.outputs.some(o=>o.type!=="workflow") && <label>选择运行
      <select value={savingRun?.runId ?? run?.runId} disabled={pending} onChange={e=>{chooseRun(e.target.value);show(undefined);}}>
        {missingRun && <option value={savingRun.runId} disabled>{caseName(savingRun.caseId)} · 待同步快照</option>}
        {runs.map(r=><option key={r.runId} value={r.runId}>{caseName(r.caseId)} · {new Date(r.finishedAt).toLocaleString()}{changedInputs(r)?" · 原输入":""}</option>)}
      </select></label>}
    {run && changedInputs(run) && contract.outputs.some(o=>o.type!=="workflow") && !preview &&
      <p role="status">这次运行的输入与当前选择不同。保存结果会保留运行时的来源版本。</p>}
    {contract.outputs.map(output=>{
      const use=outputUse(output);
      return <div key={output.id}>
        {readOnly || desk ? <strong>{output.name}</strong> : saveButton(output)}
        {desk && versions.data && !list.some(o=>o.delivery_id===d.id && o.output_id===output.id) &&
          <p className="cw-empty-material"><Bookmark size={16} aria-hidden/>还没有保存的版本。{!readOnly && "写好回答后可以留一份给后续任务使用。"}</p>}
        {!desk && !readOnly && preview?.output?.id===output.id && previewPanel}
        {!desk && !readOnly && !use.allowed && <p role="status">保存前需核对本次实际使用的输入 · {[...use.missing.map(m=>inputName(m.input,task)),...use.unexpected].join("、")}</p>}
        {list.filter(o=>o.delivery_id===d.id && o.output_id===output.id).map(o=>row(o))}
      </div>;
    })}
    {!readOnly && linked?.error && <p role="alert">{linked.error}</p>}
    {!readOnly && message && <p role="status">{message}</p>}
    {(error || versions.error) && <p role="alert">{error || versions.error}</p>}
  </section>;
  if(!desk)return panel;
  const controls=!readOnly && <>
    {contract.outputs.map(saveButton)}
    {error && !preview?.output && !removing && <p role="alert">{error}</p>}
    {preview?.output && <PracticeConfirmDialog native title={"存为"+preview.output.name+"？"} kicker={task.title}
      cancelLabel="返回修改" confirmLabel={desk.returnAfterSave?"保存并返回原任务":"确认保存"} busy={pending} onCancel={closePreview}
      onConfirm={()=>void perform(async()=>{
        await save();
        if(mounted.current)desk.returnAfterSave?.();
      })}>
      <p>{sample?"示例材料仅保存在当前浏览器中。":"这份内容会保存在本课程，供以后使用。"}{!d.platform && "保存不会把作业交给教师。"}</p>
      <pre className="cw-answer-text">{outputText(preview.body.value)}</pre>
      {preview.sources && Object.keys(preview.sources).length>0 &&
        <p>同时保存来源信息 · {Object.keys(preview.sources).map(key=>inputName(key,task)).join("、")}</p>}
      {error && <p role="alert">{error}</p>}
    </PracticeConfirmDialog>}
  </>;
  const prior=!readOnly && contract.references.map(link=>{
    if(!versions.data && !versions.error)return <div key={link.input} className="cw-prior" role="status">正在读取之前的产出…</div>;
    const selected=linked?.selected[link.input]?.version;
    const items=list.filter(item=>matchesSource(link,item,d.id));
    // A version number is local to one output. Never rank alternative sources
    // against each other or replace the student's existing pinned choice.
    const single=items.every(item=>item.task_id===items[0].task_id && item.output_id===items[0].output_id &&
      item.delivery_id===items[0].delivery_id);
    const latest=single && items.reduce<OutputVersion|undefined>((best,item)=>
      !best || item.version>best.version ? item : best,undefined);
    const item=selected || latest;
    if(!selected && desk.viewingMaterials)return null;
    return <div className="cw-prior" key={link.input}>
      <span>{item?outputName(item,sources):link.required?"本题需要作答材料":"可选材料"}
        {selected && <small role="status">已使用第 {selected.version} 版</small>}</span>
      {!selected && latest && <Button variant="secondary" size="32"
        disabled={!onSelect || pending || desk.busy || versions.checking}
        onClick={()=>void perform(()=>selectVersion(link.input,latest))}>使用第 {latest.version} 版</Button>}
      {!desk.viewingMaterials && <Button size="32" variant="ghost" onClick={desk.open}>{selected?"更换材料":latest?"查看版本":"选择材料"}</Button>}
      {!d.started && error && <p role="alert">{error}</p>}
    </div>;
  });
  const output=contract.outputs.length===1?contract.outputs[0]:undefined;
  const option=output?.type==="text" && task.mode==="instruction" && answer && !readOnly && versions.data &&
    !retry.items.some(row=>row.outputId===output.id) && !desk.saved?.some(row=>row.output===output.id &&
      list.some(item=>item.id===row.id) && sameInput(row.sources,outputUse(output).sources)) ? {
    name:output.name,
    save:()=>prepare(output,true),
  }:undefined;
  return desk.render(panel,controls,pending,prior,option);
}

export function SelectedInputs({selected,definitionOnly=false,task,sources}:{selected:SelectedOutputs;definitionOnly?:boolean;task?:PracticeTask;sources?:OutputSources}) {
  if(!Object.keys(selected).length) return null;
  if(definitionOnly)return <section><h3>使用的上游版本</h3>
    {Object.entries(selected).map(([field,item])=><p key={field}>{inputName(field,task)} · {outputName(item.version,sources)} · v{item.version.version}</p>)}
    <p>平台会核验来源版本，教师无法查看上游原件。</p>
  </section>;
  return <section><h3>以下引用内容也将提交给教师</h3>
    {Object.entries(selected).map(([field,item])=><details key={field}>
      <summary>{inputName(field,task)} · {outputName(item.version,sources)} · 第 {item.version.version} 版</summary>
      <pre className="cw-answer-text">{outputText(item.body.value)}</pre>
    </details>)}
  </section>;
}

function OutputHistory({trace}:{trace:TraceRow[]}) {
  const nodes=new Map(trace.map(item=>[item.id,item]));
  const relations=trace.filter(item=>item.source_id && nodes.has(item.source_id));
  if(!relations.length) return <p>没有可查看的来源记录。</p>;
  return <section><h3>成果来源 · {nodes.size} 个版本</h3>
    <ol>{Array.from(nodes.values()).map(node=><li key={node.id}>{node.title} · v{node.version}
      {relations.filter(edge=>edge.id===node.id).map(edge=>{
        const source=nodes.get(edge.source_id!)!;
        return <p key={edge.input}>{edge.input} 来自 {source.title} · v{source.version} · {
          edge.basis==="local_run" ? "本机运行记录" : edge.basis==="text" ? "文字引用" : "工作流副本"}</p>;
      })}
    </li>)}</ol>
  </section>;
}

function ProvideInput({platform,task,name,pending,save}:{platform?:boolean;task:PracticeTask;name:string;pending:boolean;
  save:(body:OutputSnapshot,requestId:string,done:()=>void)=>void}){
  const [text,setText]=useState("");
  const [checked,preview]=useState<{body:OutputSnapshot;requestId:string}>();
  const [error,fail]=useState("");
  const type=fieldSchema(task,"input",name)?.type==="string"?"text":"json";
  function check(){
    try {
      const body=selfInputSnapshot(task,name,{type,value:type==="text"?text:JSON.parse(text),generatedAt:new Date().toISOString()});
      preview({body,requestId:crypto.randomUUID()});fail("");
    }catch{fail("输入不符合字段要求，或包含不宜保存的内容。");}
  }
  return <details className="cw-provide"><summary className="cw-action-row">
    <SquarePen size={18} aria-hidden/><span>自行提供{type==="text"?"文本":" JSON"}<small>直接填写已有的材料</small></span>
    <ChevronDown size={16} aria-hidden/></summary>
    <label>{inputName(name,task)}<textarea value={text} disabled={pending} onChange={event=>{
      setText(event.target.value);preview(undefined);fail("");
    }}/></label>
    {error && <p role="alert">{error}</p>}
    {checked ? <>
      <p>以下内容将保存为本任务的个人输入。{!platform && "选用并提交后教师可查看。"}</p>
      <pre>{type==="text"?String(checked.body.value):JSON.stringify(checked.body.value,null,2)}</pre>
      <button type="button" disabled={pending} onClick={()=>save(checked.body,checked.requestId,()=>{
        preview(undefined);setText("");
      })}>确认保存输入</button>
      <button type="button" disabled={pending} onClick={()=>preview(undefined)}>取消</button>
    </> : <button type="button" disabled={pending || !text.trim()} onClick={check}>检查并预览</button>}
  </details>;
}
