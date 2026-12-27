import {ApiRequestError} from "@/shared/api/apiClient";
import {readAccountData,updateAccountData} from "@/shared/browser/accountStore";
import {useEffect,useMemo,useRef,useState} from "react";
import {compatibleInput,workflowCopyId,type OutputSnapshot,type OutputVersion} from "../learningPoints/outputSnapshot";
import {deliveryActions} from "@/shared/learning/practiceLifecycle";
import {practiceOperations,matchesSource} from "../learningPoints/outputContract";
import {sameWorkflowLaunch,type WorkflowLaunchContext} from "@/shared/learning/workflowLaunch";
import {sameInput,type PracticeCase,type PracticeDelivery} from "./model";
import {classRequest} from "./client";

type Selection={version:OutputVersion;body:OutputSnapshot};
export type SelectedOutputs=Record<string,Selection>;
export type CaseLaunch={owner:string;workflowId:string;context:WorkflowLaunchContext;cases:PracticeCase[]};
type InputState={key:string;selected:SelectedOutputs};
const identifiers=(selected:SelectedOutputs)=>Object.fromEntries(
  Object.entries(selected).map(([name,item])=>[name,item.version.id]));

export type OutputContext=Pick<PracticeDelivery,"outputSources"|"id"|"releaseId"|"task"|"blocked"|"started"> & Partial<Pick<PracticeDelivery,"latest">> & {platform?:true};
export function outputParams(id:string,releaseId:string,platform?:true):Record<string,string> {
  return platform ? {id,releaseId,platform:"1"} : {id,releaseId};
}
export function usePracticeInputs<T extends OutputContext|undefined>(owner:string,d:T) {
  const key=JSON.stringify(["practice-inputs",owner,d?.id,d?.releaseId]);
  const links=d?.task.outputContract?.references;
  const signature=JSON.stringify(links??[]);
  const identity=JSON.stringify([key,d?.platform,d?.task.courseId,d?.task.id,d?.task.workflowTemplateId,signature]);
  const [state,set]=useState<InputState>();
  const retained=useRef<InputState|undefined>(undefined);
  const selected=useMemo(()=>state?.key===identity && !d?.blocked ? state.selected : {},[state,identity,d?.blocked]);
  const [error,fail]=useState("");
  const [unavailable,rejectVersion]=useState<string>();
  const generation=useRef(0);
  const scope=useMemo(()=>outputParams(d?.id??"",d?.releaseId??"",d?.platform),[d?.id,d?.releaseId,d?.platform]);
  useEffect(()=>()=>{retained.current=undefined;},[identity,d?.blocked]);
  useEffect(()=>{
    const version=++generation.current;
    fail("");
    if(signature==="[]" || d?.blocked || retained.current?.key!==identity){
      retained.current=undefined;
      set(undefined);
    }
    if(signature==="[]" || d?.blocked) return;
    const current=()=>version===generation.current;
    void (async()=>{
      // A start notification refreshes the same release. Keep the selected
      // version while rechecking it, even if IndexedDB has not flushed yet.
      const persisted=retained.current ? identifiers(retained.current.selected)
        : await readAccountData<Record<string,string>>(owner,key).catch(()=>undefined);
      const saved=persisted??JSON.parse(sessionStorage.getItem(key) ?? "{}");
      const restored:SelectedOutputs={};
      for(const link of JSON.parse(signature) as NonNullable<typeof links>) {
        if(!current())return;
        const snapshot=saved?.[link.input];
        if(typeof snapshot!=="string") continue;
        try {
          const result=await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot});
          const row=result.outputs.find(o=>o.id===snapshot && matchesSource(link,o,d?.id));
          const previous=retained.current?.selected[link.input];
          if(!row?.body || !d || !compatibleInput(d.task,link.input,row.body) ||
            (previous && previous.version.digest!==row.digest)) throw Error();
          restored[link.input]={version:row,body:row.body};
        } catch {if(current())fail("原引用版本已失效或暂时无法读取，请重新选择。");}
      }
      if(current()){
        retained.current={key:identity,selected:restored};
        set(retained.current);
      }
    })().catch(()=>{if(current()){
      retained.current=undefined;set(undefined);fail("无法恢复引用，请重新选择。");
    }});
    return ()=>{generation.current++;};
  },[owner,key,scope,identity,signature,d?.blocked,d?.task]);

  function store(next:SelectedOutputs) {
    generation.current++;
    retained.current={key:identity,selected:next};
    set(retained.current);fail("");
    // Retain identifiers only. Restore each body through current server permissions.
    const ids=identifiers(next);
    const version=generation.current;
    try {sessionStorage.setItem(key,JSON.stringify(ids));} catch { /* IndexedDB is primary. */ }
    void updateAccountData(owner,key,()=>ids).catch(()=>{
      if(version===generation.current)fail("本机未能持久保存引用，下次请重新核对。");
    });
  }
  function select(input:string,version:OutputVersion,body:OutputSnapshot) {
    const link=links?.find(l=>l.input===input && matchesSource(l,version,d?.id));
    if(!d || !link) throw Error("来源与当前任务配置不一致。");
    if(!compatibleInput(d.task,input,body))throw Error("版本内容与输入格式不符。");
    store({...selected,[input]:{version,body}});
  }
  function clear(input:string) {
    const next={...selected};delete next[input];store(next);
  }
  const actions=practiceOperations(d && deliveryActions(d),links??[],d?.task.submissionMode,selected);
  const {run:{missing,allowed},submitted,receipt}=actions;
  // A response may arrive after the learner selected another version or
  // switched deliveries. Only remove the exact failed selection.
  function expire(version:string){
    const current=retained.current;
    if(current?.key!==identity)return;
    rejectVersion(version);
    const keep=Object.entries(current.selected).filter(([,item])=>item.version.id!==version);
    if(keep.length!==Object.keys(current.selected).length)store(Object.fromEntries(keep));
  }
  async function verifyBindings(sources:Record<string,string>){
    const ids=[...new Set(Object.values(sources))];
    const bindings=links?.map(ref=>Object.prototype.hasOwnProperty.call(sources,ref.input)?sources[ref.input]:"-").join(".");
    if(!bindings)throw Error("请重新核对输入要求。");
    const result=await classRequest<{verifiedBindings:{id:string;digest:string}[];complete:boolean}>(
      "outputs",{...scope,bindings}
    ).catch(error=>{
      if(error instanceof ApiRequestError && (error.status===403 || error.status===404))ids.forEach(expire);
      throw error;
    });
    // A previous service may ignore the new parameter and return an ordinary
    // list. That response cannot authorize a run, even if all IDs are present.
    if(!Array.isArray(result?.verifiedBindings) || typeof result.complete!=="boolean")
      throw Error("暂时无法一起核对引用版本，请刷新页面后再运行。");
    const checked=new Map(result.verifiedBindings.map(v=>[v.id,v.digest]));
    const missing=ids.filter(id=>!checked.has(id));
    if(!result.complete || checked.size!==ids.length || missing.length){
      missing.forEach(expire);
      throw Error("所选成果已失效或无法访问，请重新选择。");
    }
    return checked;
  }
  async function verifySources(sources:Record<string,string>,workflowId?:string,launch=false) {
    if(!d || d.blocked)throw Error("当前任务不可用，请重新进入。");
    const bindings=launch && Object.keys(sources).length ? await verifyBindings(sources) : undefined;
    const checked=new Map<string,{outputs:OutputVersion[]}>();
    for(const [name,id] of Object.entries(sources)) {
      const item=selected[name];
      if(item?.version.id!==id) throw Error("引用版本已变更，请重新选择。");
      if(item.body.type==="workflow" && workflowCopyId(d.id,item.version.id)!==workflowId)
        throw Error("当前作品与选中的工作流成果不一致，请重新选用或取消引用。");
      const link=links?.find(l=>l.input===name);
      if(bindings){
        if(!link || !matchesSource(link,item.version,d.id) || !compatibleInput(d.task,name,item.body) ||
            bindings.get(id)!==item.version.digest){
          expire(id);
          throw Error("上游成果已失效，请重新选择。");
        }
        continue;
      }
      const result=checked.get(id)??await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot:id}).catch(error=>{
        if(error instanceof ApiRequestError && (error.status===404 || error.status===403)){
          expire(item.version.id);
          throw Error("所选成果已失效或无法访问，请重新选择。");
        }
        throw error;
      });
      checked.set(id,result);
      if(!link || !result.outputs.some(o=>o.id===item.version.id && o.digest===item.version.digest &&
        matchesSource(link,o,d.id) && o.body && compatibleInput(d.task,name,o.body) && sameInput(o.body.value,item.body.value))){
        expire(item.version.id);
        throw Error("上游成果已失效，请重新选择。");
      }
    }
    if(Object.entries(sources).some(([name,id])=>retained.current?.key!==identity || retained.current.selected[name]?.version.id!==id))
      throw Error("引用版本已变更，请重新核对。");
  }
  async function verify(workflowId?:string,phase?:"submission"|"launch") {
    const submission=phase==="submission";
    if(!(submission?receipt.allowed:allowed)) throw Error("请先选择必需的上游成果。");
    await verifySources(identifiers(submission?submitted:selected),workflowId,phase==="launch");
  }
  const inputs=identifiers(selected);
  const context=d && {courseId:d.task.courseId,assignmentId:d.task.id,workflowTemplateId:d.task.workflowTemplateId,
    deliveryId:d.id,releaseId:d.releaseId,outputInputs:inputs};
  function matches(run:CaseLaunch) {
    return !!d && !d.blocked && owner===run.owner && sameWorkflowLaunch(context,run.context);
  }
  async function verifyRun(run:CaseLaunch,phase?:"launch") {
    if(!matches(run))throw Error("任务或引用版本已变更，请重新运行。");
    for(const sample of run.cases){
      const input=sample.input;
      if(!d?.task.cases.some(c=>c.id===sample.id) || Object.entries(selected).some(([field,item])=>
        item.body.type!=="workflow" && (!input || typeof input!=="object" || Array.isArray(input) ||
          !sameInput(input[field],item.body.value))))throw Error("案例与引用版本不一致，请重新选择。");
    }
    await verify(run.workflowId,phase);
    if(signature!=="[]" && (retained.current?.key!==identity ||
      !sameInput(identifiers(retained.current.selected),run.context.outputInputs)))
      throw Error("引用版本已变更，请重新运行。");
  }
  async function prepareRun(workflowId:string,cases:PracticeCase[]):Promise<CaseLaunch> {
    if(!context || !cases.length)throw Error("请选择有效的任务案例。");
    const run={owner,workflowId,context,cases:structuredClone(cases)};
    await verifyRun(run);
    return run;
  }
  const effective=useMemo(()=>{
    const fields=Object.entries(selected).filter(([,v])=>v.body.type!=="workflow");
    if(!d || !fields.length || d.task.mode==="instruction") return d;
    return {...d,task:{...d.task,cases:d.task.cases.map(c=>{
      const input=c.input;
      if(!input || typeof input!=="object" || Array.isArray(input)) return c;
      return {...c,input:{...input,...Object.fromEntries(fields.map(([name,item])=>[name,item.body.value]))}};
    })}};
  },[selected,d]);
  const submission={
    selected:submitted,missing:receipt.missing,
    inputs:identifiers(submitted),
    verify:(workflowId?:string)=>verify(workflowId,"submission"),
  };
  return {actions,selected,inputs,missing,verify,verifySources,prepareRun,verifyRun,matches,submission,effective:effective as T,select,clear,error,expire,unavailable};
}
