import {useEffect,useRef,useState} from "react";
import {Sparkles, LocateFixed} from "lucide-react";
import {readAccountData,updateAccountData} from "@/shared/browser/accountStore";
import {prepareAdvice,type Advice,type Evidence} from "../../browser/workflowAdvice";
import {workflowApiV2} from "../../application/v2/useWorkflowV2Controller";
import {BrowserWorkflowApi} from "../../browser/BrowserWorkflowApi";
import "./advice.css";

type Props=Evidence & { identity:string; locate?:(id:string)=>void; adopt?:(text:string)=>void };
const owner=async()=>workflowApiV2 instanceof BrowserWorkflowApi?workflowApiV2.currentOwner():undefined;
const running=new Set<string>();
export function AdvicePanel(props:Props) {
  return <Panel key={props.identity} {...props}/>;
}
function Panel(props:Props){
  const {definition,identity,locate,adopt}=props;
  const category="workflow-advice:"+identity;
  const [report,setReport]=useState<Advice>();
  const [account,setAccount]=useState<string>();
  const [preview,setPreview]=useState<Pick<Awaited<ReturnType<typeof prepareAdvice>>,"provider"|"content">>();
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState("");
  const alive=useRef(false);
  useEffect(()=>{
    alive.current=true;
    let active=true;
    void (async()=>{
      const id=await owner();
      if(!id)throw Error();
      const stored=await readAccountData<Advice>(id,category);
      if(active){setReport(stored);setAccount(id)}
    })().catch(()=>{if(active)fail("无法读取本机建议，请重新登录后重试。")});
    return ()=>{active=false;alive.current=false};
  },[category]);
  async function generate(){
    const key=account+":"+category;
    if(!account||running.has(key))return;
    running.add(key);setBusy(true);fail("");
    try{
      if(await owner()!==account)throw Error();
      const prepared=await prepareAdvice(account,props);
      if(!alive.current||await owner()!==account)return;
      if(!preview||preview.provider!==prepared.provider||preview.content!==prepared.content){
        setPreview({provider:prepared.provider,content:prepared.content});
        return;
      }
      setPreview(undefined);
      const result=await prepared.generate();
      if(await owner()!==account)return;
      await updateAccountData<Advice>(account,category,()=>result);
      if(alive.current)setReport(result);
    }catch(e){
      if(alive.current)fail(e instanceof Error&&/^(请先在资源中心|摘要包含|默认模型已停用)/.test(e.message)?e.message:"未能生成建议，请检查默认模型和网络后重试。");
    }finally{running.delete(key);if(alive.current)setBusy(false)}
  }
  if(!["success","failed","submitted"].includes(props.status))return <p role="status">{props.status==="cancelled"?"已取消运行，重新运行后可分析。":"运行结束后可生成建议。"}</p>;
  return <section className="wf-advice" aria-busy={busy}>
    <h3><Sparkles size={17}/> {adopt?"批阅建议":props.status==="failed"?"排查运行问题":"本次运行分析"}</h3>
    {report&&<>
      <p>{report.overview}</p>
      {report.strengths.length>0&&<><h4>做得好的地方</h4><ul>{report.strengths.map((v,i)=><li key={i}>{v}</li>)}</ul></>}
      <h4>可以改进的地方</h4>
      {report.suggestions.map(({nodeId,issue,action},i)=>{
        const node=definition.nodes.find(n=>n.id===nodeId);
        return <article key={i}><strong>{i+1}. {issue}</strong><p>{action}</p>
          {node&&(locate?<button type="button" onClick={()=>locate(nodeId)}><LocateFixed size={14}/>定位节点 · {node.label}</button>:<small>相关节点 · {node.label}</small>)}</article>
      })}
      <details><summary>分析详情</summary>{report.model} {report.tokens!=null&&" · "+report.tokens+" Token"}</details>
      {adopt&&<button type="button" disabled={busy} onClick={()=>adopt([report.overview,...report.strengths,...report.suggestions.map(s=>s.issue+" "+s.action)].join("\n"))}>加入评语草稿</button>}
    </>}
    <small>{adopt?"由教师确认后才发送给学生。":"建议仅保存在本机，供修改工作流时参考。"}分析会使用默认模型，发送节点、提示词和运行摘要，可能产生费用。不会上传原始文件。</small>
    {error&&<p role="alert">{error}</p>}
    {preview&&<div>
      <strong>发送至 {preview.provider}</strong>
      <details><summary>检查即将发送的内容</summary><pre>{JSON.stringify(JSON.parse(preview.content),null,2)}</pre></details>
      <button type="button" disabled={busy} onClick={()=>setPreview(undefined)}>取消</button>
    </div>}
    <button type="button" className="primary" disabled={busy||!account} onClick={()=>void generate()}>{busy?"正在分析…":preview?"确认发送并分析":report?"重新分析":adopt?"生成批阅建议":"生成改进建议"}</button>
  </section>;
}
