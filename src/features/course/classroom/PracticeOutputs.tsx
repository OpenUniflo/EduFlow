import {PracticeConfirmDialog} from "../practice/PracticeConfirmDialog";
import {ApiRequestError} from "@/shared/api/apiClient";
import {practiceDestination} from "@/shared/learning/practiceLink";
import {Link,useLocation} from "react-router-dom";
import {bindRun,type RunBinding} from "../learningPoints/runBinding";
import {deliveryActions,startDelivery} from "./practiceCommands";
import {OutputComparison,type OutputChange} from "./OutputComparison";
import {usePendingOutputs,type PendingOutput} from "./usePendingOutputs";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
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
type Props = {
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
  if(!d.task.outputContract || d.blocked) return null;
  return <OutputPanel key={JSON.stringify([owner,d.id,d.releaseId,deliveryActions(d).viewOnly])} {...props}/>;
}

function SourceLink({to,title,name}:{to:string;title:string;name?:string}) {
  const location=useLocation();
  return <Link to={to} state={{returnTo:location.pathname+location.search+location.hash,returnState:location.state}}>
    前往「{title}」保存{name ? "「"+name+"」" : "成果"}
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
    return to?[{to,title:titles.get(source.id)??source.title,outputId,name:source.outputContract?.outputs.find(item=>item.id===outputId)?.name}]:[];
  });
  if(!targets.length)return <p>当前版本没有可打开的来源实践，请联系教师核对。</p>;
  return <ul>{targets.map(target=>
    <li key={JSON.stringify([target.to,target.outputId])}><SourceLink {...target}/></li>)}</ul>;
}

function OutputPanel({owner,d,sources=d.outputSources,courseRevision,answer,workflowId,runs=[],onSelect,linked,onMissingAnswer}:Props) {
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

  async function prepare(output:OutputDeclaration) {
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
    if(mounted.current)show({output,body,sources,requestId:crypto.randomUUID()});
  }
  function resume(item:PendingOutput) {
    const output=contract.outputs.find(o=>o.id===item.outputId);
    if(!output)throw Error("此输出已不再可用，请核对任务版本。");
    const body=readOutputSnapshot(task,output.id,item.body);
    if(body.runId) chooseRun(body.runId);
    show({output,body,run:item.run,requestId:item.requestId,sources:item.sources,sourceVersions:item.sourceVersions});
  }
  async function save() {
    if(!preview?.output || !preview.requestId) return;
    await retry.change(preview.requestId,{requestId:preview.requestId,outputId:preview.output.id,
      body:preview.body,run:preview.run,sources:preview.sources??{},sourceVersions:preview.sourceVersions});
    if(!d.started&&!d.platform) await startDelivery(d);
    await classRequest("save-output",scope,{releaseId,requestId:preview.requestId,
      outputId:preview.output.id,body:preview.body,run:preview.run,sources:preview.sources,confirmed:true});
    await retry.change(preview.requestId);
    versions.reload();show(undefined);report("成果版本已保存到本课程的个人空间。本次保存不提交作业。");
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
    const select=selectInput.current;
    if (!mounted.current || !select) return;
    if(await select(input,item,body)===false)return;
    report("已选用 v"+item.version+"，后续新版本不会自动替换。");
  }
  function row(item:OutputVersion,input?:string) {
    const selected=input && linked && Object.prototype.hasOwnProperty.call(linked.selected,input)
      ? linked.selected[input].version : undefined;
    const replacing=selected && selected.id!==item.id;
    const reviewing=change && selected && change.input===input && change.current.version.id===selected.id &&
      change.current.version.digest===selected.digest &&
      change.candidate.version.id===item.id && change.candidate.version.digest===item.digest;
    return <div key={item.id} className="cw-output-version">
      <button type="button" disabled={pending} onClick={event=>{
        opener.current=event.currentTarget;
        void perform(async()=>{show(undefined);show({version:item,...await read(item)});});
      }}>查看 v{item.version} · {new Date(item.created_at).toLocaleString()}</button>
      {input && onSelect && !readOnly && <button type="button" disabled={pending} onClick={()=>void perform(async()=>{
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
      {!readOnly && (!input || item.output_id===selfPort(input)) && <button type="button" disabled={pending}
        onClick={()=>{fail("");setRemoving(item);}}>撤销版本</button>}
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
      <h3>{preview.output?.name ?? "已保存成果 v"+preview.version?.version}</h3>
      {savingRun && <p>来源案例 · {caseName(savingRun.caseId)} · {new Date(savingRun.generatedAt).toLocaleString()}
        {missingRun && " · 本机练习记录已移除，确认后将保存上次选定的内容。"}</p>}
      <pre className="cw-answer-text">{outputText(preview.body.value)}</pre>
      {preview.sources && Object.keys(preview.sources).length>0 && <p>同时记录来源字段 · {Object.keys(preview.sources).map(key=>preview.sourceVersions?.[key] ? key+" · v"+preview.sourceVersions[key] : key).join("、")}</p>}
      {preview.trace && <OutputHistory trace={preview.trace}/>}
      {preview.output && <><p>确认后将此版本保存到本课程的个人空间。请先检查内容，不要包含密码或私密数据。</p>
        <button type="button" disabled={pending} onClick={()=>void perform(save)}>确认保存到云端</button></>}
      <button type="button" disabled={pending} onClick={closePreview}>关闭预览</button>
    </section>;
  return <section tabIndex={-1} className="cw-card cw-practice-outputs" aria-label="个人成果版本">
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
        <p>撤销后，后续实践不能再选用这一版本。已提交的记录会保留。</p>
      </> : <>
        <p>{contract.outputs.find(o=>o.id===removing.outputId)?.name} · {new Date(removing.body.generatedAt).toLocaleString()}</p>
        <p>未同步的内容可能丢失，云端已保存的版本会保留。</p>
      </>}
      {error && <p role="alert">{error}</p>}
    </PracticeConfirmDialog>}
    {readOnly && d.latest && !!contract.references.length && <p>本次交件的引用可在回执中核对。修改个人版本不会改变已交内容。</p>}
    {!!((!readOnly && contract.references.length) || contract.outputs.length) && <button type="button" disabled={pending || (!versions.data && !versions.error)} onClick={()=>{
      compare(undefined);
      if(preview?.version) show(undefined);
      fail("");report("");
      refresh(value=>value+1);
    }}>刷新成果版本</button>}
    {!versions.data && !versions.error && <p role="status">正在读取成果版本…</p>}
    {versions.data && (missingLocal || missingSource) && <p>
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
      return <div key={link.input} className="cw-reference"><h3>引用成果 · {inputName(link.input,task)} · {link.required?"必需":"可选"}</h3>
        {link.allowSelf && link.input!=="workflow" && onSelect && <ProvideInput task={task} name={link.input} pending={pending}
          save={(body,requestId,done)=>void perform(async()=>{
            if(!d.started&&!d.platform)await startDelivery(d);
            await classRequest("save-input",scope,{releaseId,input:link.input,requestId,body,confirmed:true});
            done();versions.reload();report("已保存自行提供的版本，请核对后选用。");
          })}/>}
        {unavailable && <p role="alert">原引用 v{selected.version} 已不在可用版本中，请取消引用后重新选择。</p>}
        {linked && selected && <p>已选 {outputName(selected,sources)} · v{selected.version}
          {onSelect && <button type="button" disabled={pending} onClick={()=>{compare(undefined);linked.clear(link.input);report("");fail("");show(undefined);}}>取消引用</button>}</p>}
        {items.map(o=><div key={o.id}>
          <strong>{outputName(o,sources)}</strong>
          {row(o,link.input)}
        </div>)}
        {versions.data && !selected && !items.length && <p>{link.allowSelf?"可自行提供，也可以从来源实践保存成果。":link.required?"请回到来源实践生成并保存成果。":"暂无可用版本，可以跳过。"}</p>}
        {versions.data && !versions.checking && link.required && !items.length && (!selected || unavailable) &&
          <SourceLinks d={d} sources={sources} courseRevision={courseRevision} link={link}/>}
      </div>;
    })}
    {!!contract.outputs.length && <h3>个人成果版本</h3>}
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
        {readOnly ? <strong>{output.name}</strong> : <button type="button" disabled={pending || !use.allowed} onClick={event=>{
          if(!answer && task.mode==="instruction" && onMissingAnswer){onMissingAnswer();return;}
          opener.current=event.currentTarget;
          void perform(()=>prepare(output));
        }}>预览并保存 · {output.name}</button>}
        {!readOnly && preview?.output?.id===output.id && previewPanel}
        {!readOnly && !use.allowed && <p role="status">保存前需核对本次实际使用的输入 · {[...use.missing.map(m=>inputName(m.input,task)),...use.unexpected].join("、")}</p>}
        {list.filter(o=>o.delivery_id===d.id && o.output_id===output.id).map(o=>row(o))}
      </div>;
    })}
    {!readOnly && linked?.error && <p role="alert">{linked.error}</p>}
    {!readOnly && message && <p role="status">{message}</p>}
    {(error || versions.error) && <p role="alert">{error || versions.error}</p>}
  </section>;
}

export function SelectedInputs({selected,definitionOnly=false,task,sources}:{selected:SelectedOutputs;definitionOnly?:boolean;task?:PracticeTask;sources?:OutputSources}) {
  if(!Object.keys(selected).length) return null;
  if(definitionOnly)return <section><h3>使用的上游版本</h3>
    {Object.entries(selected).map(([field,item])=><p key={field}>{inputName(field,task)} · {outputName(item.version,sources)} · v{item.version.version}</p>)}
    <p>平台会核验来源版本，教师无法查看上游原件。</p>
  </section>;
  return <section><h3>以下引用内容也将提交给教师</h3>
    {Object.entries(selected).map(([field,item])=><details key={field}>
      <summary>{inputName(field,task)} · {outputName(item.version,sources)} · v{item.version.version}</summary>
      <pre className="cw-answer-text">{outputText(item.body.value)}</pre>
    </details>)}
  </section>;
}

function OutputHistory({trace}:{trace:TraceRow[]}) {
  const nodes=new Map(trace.map(item=>[item.id,item]));
  const relations=trace.filter(item=>item.source_id && nodes.has(item.source_id));
  if(!relations.length) return <p>没有可核对的上游记录。</p>;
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

function ProvideInput({task,name,pending,save}:{task:PracticeTask;name:string;pending:boolean;
  save:(body:OutputSnapshot,requestId:string,done:()=>void)=>void}){
  const [text,setText]=useState("");
  const [checked,preview]=useState<{body:OutputSnapshot;requestId:string}>();
  const [error,fail]=useState("");
  const type=fieldSchema(task,"input",name)?.type==="string"?"text":"json";
  function check(){
    try {
      const body=selfInputSnapshot(task,name,{type,value:type==="text"?text:JSON.parse(text),generatedAt:new Date().toISOString()});
      preview({body,requestId:crypto.randomUUID()});fail("");
    }catch{fail("输入不符合字段要求，或包含不宜提交的内容。");}
  }
  return <details><summary>自行提供{type==="text"?"文本":" JSON"}</summary>
    <label>{inputName(name,task)}<textarea value={text} disabled={pending} onChange={event=>{
      setText(event.target.value);preview(undefined);fail("");
    }}/></label>
    {error && <p role="alert">{error}</p>}
    {checked ? <>
      <p>以下内容将保存为本任务的个人输入。选用并提交后教师可查看。</p>
      <pre>{type==="text"?String(checked.body.value):JSON.stringify(checked.body.value,null,2)}</pre>
      <button type="button" disabled={pending} onClick={()=>save(checked.body,checked.requestId,()=>{
        preview(undefined);setText("");
      })}>确认保存输入</button>
      <button type="button" disabled={pending} onClick={()=>preview(undefined)}>取消</button>
    </> : <button type="button" disabled={pending || !text.trim()} onClick={check}>检查并预览</button>}
  </details>;
}
