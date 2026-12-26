import type {AssignmentCaseResult,SelectedResultReceipt} from "@/shared/learning/assignmentAttempt";

export function SubmittedCases({rows,bindings,format}:{rows?:readonly AssignmentCaseResult[];bindings?:SelectedResultReceipt["inputVersions"];format?:(value:unknown)=>string}){
  if(!rows?.length)return null;
  return <section>
    <h4>本机运行声明 · {rows.length} 次</h4>
    <p>由学生设备提供，未经服务端复跑，不作为自动成绩。</p>
    {rows.map(row=><details key={row.runId}><summary>{row.name} · v{row.revision}</summary>
      <p>运行编号 {row.runId}</p>
      {Object.entries(bindings?.find(b=>b.runId===row.runId)?.fields??{}).map(([name,version])=>
        <p key={name} className="cw-answer-text">引用版本 · {name} · {version}</p>)}
      {row.output!=null && <pre>{format ? format(row.output) : JSON.stringify(row.output,null,2)}</pre>}
    </details>)}
  </section>;
}
