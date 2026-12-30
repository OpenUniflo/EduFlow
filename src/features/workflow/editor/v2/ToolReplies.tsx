import { stepSucceeded } from "../../domain/v2/runData";
import { useEffect, useState } from "react";
import type { JsonValue, WorkflowStepV2 } from "../../domain/v2/types";
import { gridRows, row, unwrap } from "./resultContent";
import { ResultTable } from "./ResultTable";

export function toolValue(text:string):JsonValue {
  try { return JSON.parse(text) as JsonValue; } catch { return text; }
}

// Only project the selected final value. Execution metadata proves provenance
// and establishes order, but must never supply extra output to the student.
export function matchReplies(value:JsonValue, steps:WorkflowStepV2[]){
  if (!Array.isArray(value) || !value.length || !value.every(row)) return;
  const replies = new Map(value.map(item=>[item.toolCallId,item]));
  if (replies.size !== value.length) return;
  for(const step of steps){
    if(!stepSucceeded(step)) continue;
    const calls=row(step.input) && step.input.toolCalls;
    const messages=row(step.output) && step.output.toolMessages;
    if(!Array.isArray(calls)||!Array.isArray(messages)||calls.length!==value.length||messages.length!==calls.length) continue;
    const originals = new Map(messages.filter(row).map(item=>[item.toolCallId,item]));
    const ordered=calls.flatMap(call=>{
      if(!row(call)||typeof call.id!=="string"||!call.id||typeof call.name!=="string")return [];
      const message=replies.get(call.id),source=originals.get(call.id);
      if(!message||!source||message.role!=="tool"||message.name!==call.name||message.id!==source.id||
        typeof message.id!=="string"||!Array.isArray(message.content)||JSON.stringify(message.content)!==JSON.stringify(source.content))return [];
      return [{id:call.id,name:call.name,blocks:message.content}];
    });
    if(new Set(ordered.map(x=>x.id)).size===value.length)return ordered;
  }
}

function ReplyText({text}:{text:string}){
  const [table,setTable]=useState<ReturnType<typeof gridRows>>();
  useEffect(()=>{
    let current=true;
    if(text.length>250000 || !text.includes(",") || !text.includes("\n"))return;
    void import("csv-parse/browser/esm/sync").then(({parse})=>{
      const matrix=parse(text,{bom:true,skip_empty_lines:true,to:5002,max_record_size:128*1024}) as string[][];
      if(current && matrix.length>1 && matrix.length<=5001 && matrix[0].length>1 && matrix[0].length<=128)
        setTable(gridRows(matrix));
    }).catch(()=>{ /* Ambiguous or invalid CSV stays plain text. */ });
    return ()=>{current=false;};
  },[text]);
  return table?<ResultTable {...table}/>:<div className="wf-answer-text">{text||"工具未返回内容。"}</div>;
}

export function ToolReplies({replies}:{replies:NonNullable<ReturnType<typeof matchReplies>>}){
  return <section aria-label="实际工具返回">{replies.map(({id,name,blocks},i)=>
    <article key={id}><h4>{i+1}. {name} · 执行成功 · 实际返回</h4>
      {!blocks.length && <p>工具未返回内容。</p>}
      {blocks.map((block,j)=>{
        if(!row(block)||block.type!=="text"||typeof block.text!=="string")
          return <p key={j}>非文本返回，请查看原始输出。</p>;
        const parsed=unwrap(toolValue(block.text));
        const body=row(parsed)&&typeof parsed.csv==="string"?parsed.csv:parsed;
        const text=typeof body==="string"?body:body===null?"":JSON.stringify(body,null,2);
        return <ReplyText key={j+":"+text} text={text}/>;
      })}
    </article>)}</section>;
}
