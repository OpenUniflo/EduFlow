import type { LinkedAnswerWork } from "@/shared/learning/assignmentAttempt";

export function LinkedWorkDetails({work,preview=false}:{work?:LinkedAnswerWork;preview?:boolean}) {
  if(!work)return null;
  return <section className="ef-practice-workflow-snapshot">
    <h3>关联作品 · {work.name} · v{work.revision}</h3>
    <p>{work.origin==="browser"?"本人提供的本机定义":"本人保存的在线定义"} · {work.references.length} 个固定子流程</p>
    {preview && <p>教师可查看下列流程定义、脚本、提示词及固定参数。个人连接、运行输入、输出和日志不会随作品提交。请先核对其中是否有私人信息。</p>}
    {[work.definition,...work.references].map((item,index)=><details key={index}>
      <summary>{index?"固定子流程":"查看作品定义"} · {String(item.name)} · v{String(item.revision)}</summary>
      <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(item,null,2)}</pre>
    </details>)}
  </section>;
}
