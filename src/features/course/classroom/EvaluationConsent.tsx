import {createRoot} from "react-dom/client";
import {WorkflowDialog} from "@/features/workflow/editor/v2/WorkflowDialog";
import "@/features/workflow/editor/v2/workflowTransfer.css";

export function confirmEvaluation(target:string,characters:number,files:string[]) {
  return new Promise<boolean>(resolve=>{
    const host=document.createElement("div");
    document.body.appendChild(host);
    const root=createRoot(host);
    function finish(yes:boolean){
      root.unmount();
      host.remove();
      resolve(yes);
    }
    root.render(<WorkflowDialog title="确认本次自评" className="wf-transfer" showClose={false} onClose={()=>finish(false)}>
      <div className="wt-content">
        <div className="wt-summary">{target}</div>
        <p>将发送题目、评分标准、案例输入及待评输出，共约 {characters.toLocaleString("zh-CN")} 个字符。自评仅供参考，由教师定评。</p>
        {files.length>0&&<p>涉及 {files.join("、")}。会包含文件信息和输出中引用的内容，不会发送原文件。</p>}
        {characters>24000&&<p className="wt-risk">本次内容较长，完整评价可能产生较高费用。也可以跳过自评，直接提交给老师。</p>}
      </div>
      <footer><button type="button" onClick={()=>finish(false)}>跳过自评</button>
        <button className="primary" type="button" onClick={()=>finish(true)}>发送并评价</button></footer>
    </WorkflowDialog>);
  });
}
