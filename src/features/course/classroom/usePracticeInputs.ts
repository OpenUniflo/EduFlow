import {readAccountData,updateAccountData} from "@/shared/browser/accountStore";
import {useEffect,useMemo,useRef,useState} from "react";
import {compatibleInput,workflowCopyId,type OutputSnapshot,type OutputVersion} from "../learningPoints/outputSnapshot";
import {inputOperation,matchesSource,submissionReferences} from "../learningPoints/outputContract";
import type {PracticeDelivery} from "./model";
import {classRequest} from "./client";

type Selection={version:OutputVersion;body:OutputSnapshot};
export type SelectedOutputs=Record<string,Selection>;

export type OutputContext=Pick<PracticeDelivery,"outputSources"|"id"|"releaseId"|"task"|"blocked"|"started"> & {platform?:true};
export function outputParams(id:string,releaseId:string,platform?:true):Record<string,string> {
  return platform ? {id,releaseId,platform:"1"} : {id,releaseId};
}
export function usePracticeInputs<T extends OutputContext|undefined>(owner:string,d:T) {
  const key=JSON.stringify(["practice-inputs",owner,d?.id,d?.releaseId]);
  const links=d?.task.outputContract?.references;
  const [state,set]=useState<{key:string;selected:SelectedOutputs}>();
  const selected=useMemo(()=>state?.key===key && !d?.blocked ? state.selected : {},[state,key,d?.blocked]);
  const [error,fail]=useState("");
  const generation=useRef(0);
  const scope=useMemo(()=>outputParams(d?.id??"",d?.releaseId??"",d?.platform),[d?.id,d?.releaseId,d?.platform]);
  const signature=JSON.stringify(links??[]);
  useEffect(()=>{
    const version=++generation.current;
    fail("");
    set(undefined);
    if(signature==="[]" || d?.blocked) return;
    const current=()=>version===generation.current;
    void (async()=>{
      const persisted=await readAccountData<Record<string,string>>(owner,key).catch(()=>undefined);
      const saved=persisted??JSON.parse(sessionStorage.getItem(key) ?? "{}");
      const restored:SelectedOutputs={};
      for(const link of JSON.parse(signature) as NonNullable<typeof links>) {
        if(!current())return;
        const snapshot=saved?.[link.input];
        if(typeof snapshot!=="string") continue;
        try {
          const result=await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot});
          const row=result.outputs.find(o=>o.id===snapshot && matchesSource(link,o,d?.id));
          if(!row?.body || !d || !compatibleInput(d.task,link.input,row.body)) throw Error();
          restored[link.input]={version:row,body:row.body};
        } catch {if(current())fail("原引用版本已失效或暂时无法读取，请重新选择。");}
      }
      if(current())set({key,selected:restored});
    })().catch(()=>{if(current())fail("无法恢复引用，请重新选择。");});
    return ()=>{generation.current++;};
  },[owner,key,scope,signature,d?.blocked,d?.task]);

  function store(next:SelectedOutputs) {
    generation.current++;
    set({key,selected:next});fail("");
    // Retain identifiers only. Restore each body through current server permissions.
    const ids=Object.fromEntries(Object.entries(next).map(([k,v])=>[k,v.version.id]));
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
  const {missing,allowed}=inputOperation(links??[],selected);
  const submittedLinks=submissionReferences(links??[],d?.task.submissionMode);
  const submitted=Object.fromEntries(Object.entries(selected).filter(([field])=>submittedLinks.some(link=>link.input===field)));
  const receipt=inputOperation(submittedLinks,submitted);
  async function verify(workflowId?:string,submission=false) {
    if(!d)return;
    if(!(submission?receipt.allowed:allowed)) throw Error("请先选择必需的上游成果。");
    for(const [name,item] of Object.entries(submission?submitted:selected)) {
      if(item.body.type==="workflow" && workflowCopyId(d.id,item.version.id)!==workflowId)
        throw Error("当前作品与选中的工作流成果不一致，请重新选用或取消引用。");
      const result=await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot:item.version.id});
      if(!result.outputs.some(o=>o.id===item.version.id && o.digest===item.version.digest && o.body && compatibleInput(d.task,name,o.body)))
        throw Error("上游成果已失效，请重新选择。");
    }
  }
  const inputs=Object.fromEntries(Object.entries(selected).map(([name,item])=>[name,item.version.id]));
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
    inputs:Object.fromEntries(Object.entries(submitted).map(([name,item])=>[name,item.version.id])),
    verify:(workflowId?:string)=>verify(workflowId,true),
  };
  return {selected,inputs,missing,verify,submission,effective:effective as T,select,clear,error};
}
