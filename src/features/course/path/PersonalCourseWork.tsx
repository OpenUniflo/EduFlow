import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest } from "@/shared/api/apiClient";

type Suggestion={id:string;title:string;description:string;requirements:string[];deliverable:string;standards:Array<{id:string;title:string;version:number}>};
export function PersonalCourseWork({courseId}:{courseId:string}) {
  const [preview,setPreview]=useState<Suggestion>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const navigate=useNavigate();
  type WorkflowOption={source_assignment:string;title:string;requirements:string[];deliverable:string;rubric:string[];resource_version:string};
  const [options,setOptions]=useState<WorkflowOption[]>();
  const [index,setIndex]=useState(0);
  async function workflow(adopt:boolean) {
    setBusy(true);setError("");
    try {
      if(!adopt){
        const result=await apiRequest<{items:WorkflowOption[]}>("/api/learning",{method:"POST",body:JSON.stringify({action:"find-private-workflows",courseId})});
        setOptions(result.items);setIndex(0);
      } else {
        const selected=options?.[index];if(!selected)return;
        const result=await apiRequest<{assignmentId:string}>("/api/learning",{method:"POST",body:JSON.stringify({action:"adopt-private-workflow",courseId,sourceAssignment:selected.source_assignment,resourceVersion:selected.resource_version})});
        navigate("/courses/"+encodeURIComponent(courseId)+"/assignments/"+encodeURIComponent(result.assignmentId),{state:{returnTo:"/?object=route&objectCourseId="+encodeURIComponent(courseId)}});
        window.location.reload();
      }
    }catch(cause){setError(cause instanceof Error?cause.message:"读取工作流失败");}
    finally{setBusy(false);}
  }
  async function submit(adopt:boolean) {
    setBusy(true);setError("");
    try {
      if(adopt && preview) {
        const result=await apiRequest<{assignmentId:string}>("/api/learning",{method:"POST",body:JSON.stringify({action:"adopt-private-work",courseId,proposalId:preview.id})});
        // Reload the canonical runtime after its curriculum gains an assignment.
        const target="/courses/"+encodeURIComponent(courseId)+"/assignments/"+encodeURIComponent(result.assignmentId);
        navigate(target,{state:{returnTo:"/?object=route&objectCourseId="+encodeURIComponent(courseId)}});
        window.location.reload();
      } else {
        setPreview(await apiRequest<Suggestion>("/api/learning",{method:"POST",body:JSON.stringify({action:"suggest-private-work",courseId})}));
      }
    } catch(cause){setError(cause instanceof Error?cause.message:"作品建议暂时无法读取，请重试。");}
    finally {setBusy(false);}
  }
  return <details className="ef-personal-goal ef-private-work"><summary>用作品检验这门课的学习目标</summary>
    <button type="button" className="ef-ui-btn ef-ui-btn--secondary" disabled={busy} onClick={()=>void workflow(false)}>查找适合本课的工作流作品</button>
    {options && (options.length ? <section><label>参考课作品<select value={index} disabled={busy} onChange={e=>setIndex(Number(e.target.value))}>
      {options.map((item,i)=><option key={item.source_assignment} value={i}>{item.title}</option>)}</select></label>
      <p>{options[index].deliverable}</p><ul>{options[index].rubric.map((item,i)=><li key={i}>{item}</li>)}</ul>
      <button type="button" className="ef-ui-btn ef-ui-btn--primary" disabled={busy} onClick={()=>void workflow(true)}>采用工作流并打开练习</button></section>:<p>参考课暂无完整落在当前学习范围内的可独立运行的练习。</p>)}
    {!preview && <button type="button" className="ef-ui-btn ef-ui-btn--secondary" disabled={busy} onClick={()=>void submit(false)}>为我设计作品任务</button>}
    {preview && <><h3>{preview.title}</h3><p>{preview.description}</p><ul>{preview.requirements.map(t=><li key={t}>{t}</li>)}</ul>
      <p>交付物 · {preview.deliverable}</p><p>采用的课程标准</p><ul>{preview.standards.map(s=><li key={s.id}>{s.title}（v{s.version}）</li>)}</ul>
      <button type="button" className="ef-ui-btn ef-ui-btn--primary" disabled={busy} onClick={()=>void submit(true)}>加入我的课并打开作品任务</button></>}
    {busy && <p role="status">正在处理…</p>}{error && <p role="alert">{error}</p>}
  </details>;
}
