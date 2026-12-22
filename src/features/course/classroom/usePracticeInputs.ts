import {useEffect,useMemo,useState} from "react";
import type {OutputSnapshot,OutputVersion} from "../learningPoints/outputSnapshot";
import {validateSchemaValue} from "../../workflow/domain/v2/validation";
import {fieldSchema} from "../learningPoints/outputContract";
import type {PracticeDelivery} from "./model";
import {classRequest} from "./client";

type Selection={version:OutputVersion;body:OutputSnapshot};
export type SelectedOutputs=Record<string,Selection>;

export function usePracticeInputs(owner:string,d:PracticeDelivery) {
  const key=JSON.stringify(["practice-inputs",owner,d.id,d.releaseId]);
  const [selected,set]=useState<SelectedOutputs>({});
  const links=d.task.outputContract?.references;
  const [error,fail]=useState("");
  const scope=useMemo(()=>({id:d.id,releaseId:d.releaseId}),[d.id,d.releaseId]);
  useEffect(()=>{
    if(!links?.length || d.blocked) return;
    let live=true;
    void (async()=>{
      const saved=JSON.parse(sessionStorage.getItem(key) ?? "{}");
      for(const link of links) {
        const snapshot=saved?.[link.input];
        if(typeof snapshot!=="string") continue;
        try {
          const result=await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot});
          const row=result.outputs.find(o=>o.id===snapshot && o.task_id===link.taskId && o.output_id===link.outputId);
          if(!row?.body) throw Error();
          const body=row.body;
          if(live) set(prev=>({...prev,[link.input]:{version:row,body}}));
        } catch {if(live) fail("原引用版本已失效或暂时无法读取，请重新选择。");}
      }
    })().catch(()=>{if(live)fail("无法恢复引用，请重新选择。");});
    return ()=>{live=false};
  },[key,scope,links,d.blocked]);

  function store(next:SelectedOutputs) {
    set(next);fail("");
    try {sessionStorage.setItem(key,JSON.stringify(Object.fromEntries(Object.entries(next).map(([k,v])=>[k,v.version.id]))));}
    catch {fail("已选成果仅保留到刷新前。");}
  }
  function select(input:string,version:OutputVersion,body:OutputSnapshot) {
    const link=links?.find(l=>l.input===input && l.taskId===version.task_id && l.outputId===version.output_id);
    if(!link) throw Error("来源与当前任务配置不一致。");
    if(body.type!=="workflow") {
      const schema=fieldSchema(d.task,"input",input);
      if(!schema || !validateSchemaValue(schema,body.value).valid) throw Error("版本内容与输入格式不符。");
    }
    store({...selected,[input]:{version,body}});
  }
  function clear(input:string) {
    const next={...selected};delete next[input];store(next);
  }
  const missing=links?.filter(l=>l.required && !Object.prototype.hasOwnProperty.call(selected,l.input)) ?? [];
  async function verify() {
    if(missing.length) throw Error("请先选择必需的上游成果。");
    for(const item of Object.values(selected)) {
      const result=await classRequest<{outputs:OutputVersion[]}>("outputs",{...scope,snapshot:item.version.id});
      if(!result.outputs.some(o=>o.id===item.version.id && o.digest===item.version.digest))
        throw Error("上游成果已失效，请重新选择。");
    }
  }
  const inputs=Object.fromEntries(Object.entries(selected).map(([name,item])=>[name,item.version.id]));
  const effective=useMemo(()=>{
    const fields=Object.entries(selected).filter(([,v])=>v.body.type!=="workflow");
    if(!fields.length || d.task.mode==="instruction") return d;
    return {...d,task:{...d.task,cases:d.task.cases.map(c=>{
      const input=c.input;
      if(!input || typeof input!=="object" || Array.isArray(input)) return c;
      return {...c,input:{...input,...Object.fromEntries(fields.map(([name,item])=>[name,item.body.value]))}};
    })}};
  },[selected,d]);
  return {selected,inputs,missing,verify,effective,select,clear,error};
}
