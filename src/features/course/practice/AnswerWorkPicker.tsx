import {useState,useRef,useEffect} from "react";
import {GitBranch,Search,X} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {TextField} from "@/shared/ui/Field";
import {workflowApiV2} from "@/features/workflow/application/v2/useWorkflowV2Controller";
import {WorkflowCreateDialog} from "@/features/workflow/pages/WorkflowCreateDialog";
import type {WorkflowSummaryV2,WorkflowRevisionSummary} from "@/features/workflow/domain/v2/types";
import {answerSelection} from "./answerSelection";
import type {WorkSelection} from "./linkedAnswer";
import "./practice.css";

type Picker = {choose(work:WorkSelection):void;close():void};

export function CreateAnswerWork({choose,close,fail}:Picker & {fail(message:string):void}) {
  const live=useRef(false);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  return <WorkflowCreateDialog onClose={close} onCreated={id=>{
    void workflowApiV2.get(id).then(({definition,archived})=>{
      if(archived || definition.workflowId!==id)throw Error();
      if(live.current)choose(answerSelection(id,definition.revision,definition.name));
    }).catch(()=>{
      if(live.current){close();fail("作品已创建，请从我的作品重新选择版本。");}
    });
  }}/>;
}

export function AnswerWorkPicker({title,choose,close,embedded}:Picker & {title:string;embedded?:boolean}) {
  const [works, setWorks] = useState<WorkflowSummaryV2[]>([]);
  const [worksLoading, setWorksLoading] = useState(false);
  const [worksError, setWorksError] = useState("");
  const [workQuery, setWorkQuery] = useState("");
  const [workRefresh, setWorkRefresh] = useState(0);
  const [revisions, setRevisions] = useState<Record<string, WorkflowRevisionSummary[]>>({});
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [pickerWorkId, setPickerWorkId] = useState<string | null>(null);
  const [pickerRevision, setPickerRevision] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    setWorksLoading(true); setWorksError("");
    void workflowApiV2.listPage({ search: workQuery, scope: "all", sort: "updated", page: 1, pageSize: 24 })
      .then((page) => { if (live) setWorks(page.items.filter((item) => !item.archived)); })
      .catch(() => { if (live) setWorksError("作品暂时无法加载，请重试。"); })
      .finally(() => { if (live) setWorksLoading(false); });
    return () => { live = false; };
  }, [workQuery, workRefresh]);

  useEffect(() => {
    if (!works.length) return;
    let live = true;
    setRevisionsLoading(true);
    void Promise.all(works.slice(0, 8).map(async (work) => {
      try {
        const page = await workflowApiV2.revisions(work.workflowId);
        return [work.workflowId, page.items] as const;
      } catch {
        return [work.workflowId, [{ revision: work.revision, name: work.name, createdAt: work.updatedAt ?? "", definitionHash: "", availability: "available" as const }]] as const;
      }
    })).then((entries) => { if (live) setRevisions(Object.fromEntries(entries)); }).finally(() => { if (live) setRevisionsLoading(false); });
    return () => { live = false; };
  }, [works]);

  useEffect(() => {
    const first = works[0];
    const selected = works.find((item) => item.workflowId === pickerWorkId);
    if (first && !selected) { setPickerWorkId(first.workflowId); setPickerRevision(first.revision); }
  }, [pickerWorkId, works]);

  const pickerWork = works.find((item) => item.workflowId === pickerWorkId);
  const picked=pickerWork && (revisions[pickerWork.workflowId] ?? [pickerWork]).find(row=>row.revision===pickerRevision);
  return <div className="ef-practice-work-picker ef-practice-overlay-card" role={embedded?undefined:"dialog"} aria-modal={embedded?undefined:true} aria-labelledby="practice-pick-title">
    <div className="ef-practice-work-picker-head">
      <div><span className="ef-practice-overlay-kicker">{title} · 本次尝试</span><h3 id="practice-pick-title">从我的作品选择</h3></div>
      <button type="button" className="ef-home-icon" aria-label="关闭作品选择" onClick={close}><X size={14} /></button>
    </div>
    <TextField aria-label="搜索作品" placeholder="搜索作品" value={workQuery} onChange={(event) => setWorkQuery(event.target.value)} icon={<Search size={15} />} />
    <div className="ef-practice-work-results">
      {worksLoading ? <p role="status">正在加载作品…</p> : worksError ? <p role="alert">{worksError}<button type="button" onClick={() => setWorkRefresh((value) => value + 1)}>重试</button></p> : works.map((item) => <article className={`ef-practice-pick-work ${item.workflowId === pickerWork?.workflowId ? "is-selected" : ""}`} key={item.workflowId}>
        <span className="ef-practice-pick-icon" aria-hidden="true"><GitBranch size={16} /></span>
        <div className="ef-practice-pick-main">
          <b title={item.name}>{item.name}</b>
          <span>工作流 · {item.nodeCount ?? 0} 个节点</span>
          <div className="ef-practice-versions" role="radiogroup" aria-label={`${item.name} 版本`}>
            {(revisions[item.workflowId] ?? [{ revision: item.revision, name: item.name, createdAt: item.updatedAt ?? "", definitionHash: "", availability: "available" as const }]).map((revision) => <label key={revision.revision} className={`ef-practice-version-option ${item.workflowId === pickerWork?.workflowId && revision.revision === pickerRevision ? "is-selected" : ""}`}>
              <input type="radio" name="practice-work-version" checked={item.workflowId === pickerWork?.workflowId && revision.revision === pickerRevision} onChange={() => { setPickerWorkId(item.workflowId); setPickerRevision(revision.revision); }} />
              <b>v{revision.revision}</b>
              <span>{formatTime(revision.createdAt)}</span>
            </label>)}
          </div>
        </div>
      </article>)}
      {!worksLoading && !worksError && !works.length ? <p>没有匹配的作品。可以新建一个工作流并关联。</p> : null}
    </div>
    <div className="ef-practice-pick-foot">
      <span>选中的版本会在提交时保存，之后修改作品不影响这次提交。</span>
      <Button variant="primary" size="32" disabled={worksLoading || !!worksError || !pickerWork || !picked} onClick={() => pickerWork && picked && choose(answerSelection(pickerWork.workflowId,picked.revision,picked.name))}>选择 v{pickerRevision ?? pickerWork?.revision ?? 1}</Button>
    </div>
    {revisionsLoading ? <p className="ef-practice-note" role="status">正在读取作品版本…</p> : null}
  </div>;
}

function formatTime(value?: string) {
  return value ? new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "未知";
}
