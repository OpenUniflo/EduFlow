import {useState,useRef,useEffect} from "react";
import {GitBranch,X} from "lucide-react";
import {Button} from "@/shared/ui/Button";
import {WorkChoices} from "./WorkChoices";
import {studentWorkMeta} from "../classroom/studentWorks";
import {workflowApiV2} from "@/features/workflow/application/v2/useWorkflowV2Controller";
import {WorkflowCreateDialog} from "@/features/workflow/pages/WorkflowCreateDialog";
import type {WorkflowSummaryV2,WorkflowRevisionSummary} from "@/features/workflow/domain/v2/types";
import {answerSelection} from "./answerSelection";
import type {WorkSelection} from "./linkedAnswer";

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
  return <div className="ef-practice-work-picker ef-practice-overlay-card" role={embedded?undefined:"dialog"} aria-modal={embedded?undefined:true} aria-labelledby="practice-pick-title">
    <div className="ef-practice-work-picker-head">
      <div><span className="ef-practice-overlay-kicker">{title} · 本次尝试</span><h3 id="practice-pick-title">从我的作品选择</h3></div>
      <button type="button" className="ef-home-icon" aria-label="关闭作品选择" onClick={close}><X size={14} /></button>
    </div>
    <WorkChoices api={workflowApiV2} source="documents"
      empty={<p>还没有可用作品。可以新建一个工作流并关联。</p>}>
      {items => <VersionChoices works={items} choose={choose} />}
    </WorkChoices>
  </div>;
}

function VersionChoices({ works, choose }: { works: WorkflowSummaryV2[]; choose: Picker["choose"] }) {
  const [selection, select] = useState(() => ({ id: works[0].workflowId, revision: works[0].revision }));
  const [revisions, setRevisions] = useState(new Map<string, WorkflowRevisionSummary[] | null>());
  const live = useRef(false);

  async function read(workflowId: string) {
    const rows = await workflowApiV2.revisions(workflowId).then(result => result.items).catch(() => null);
    if (live.current) setRevisions(current => new Map(current).set(workflowId, rows));
  }
  function retry(workflowId: string) {
    setRevisions(current => { const next = new Map(current); next.delete(workflowId); return next; });
    void read(workflowId);
  }

  useEffect(() => {
    live.current = true;
    let cancelled = false;
    // Bound concurrent reads without truncating the works on this page.
    async function readPage() {
      const batchSize = 8;
      for (let start = 0; !cancelled && start < works.length; start += batchSize) {
        await Promise.all(works.slice(start, start + batchSize).map(item => read(item.workflowId)));
      }
    }
    void readPage();
    return () => { live.current = false; cancelled = true; };
  }, [works]);

  const picked = revisions.get(selection.id)?.find(row => row.revision === selection.revision);
  return <>
    <div className="ef-practice-work-results">
      {works.map(item => {
        const selected = item.workflowId === selection.id;
        const rows = revisions.get(item.workflowId);
        return <article className={`ef-practice-pick-work ${selected ? "is-selected" : ""}`} key={item.workflowId}>
          <span className="ef-practice-pick-icon" aria-hidden="true"><GitBranch size={16} /></span>
          <div className="ef-practice-pick-main">
            <b title={item.name}>{item.name}</b>
            <span>工作流 · 当前 {studentWorkMeta(item)}</span>
            {rows === undefined ? <span>正在读取作品版本…</span>
              : rows === null ? <p role="alert">作品版本暂时无法加载。<Button size="32" onClick={() => retry(item.workflowId)}>重试</Button></p>
              : !rows.length ? <span>没有可用版本。</span>
              : <div className="ef-practice-versions" role="radiogroup" aria-label={`${item.name} 版本`}>
                {rows.map(row => {
                  const checked = selected && row.revision === selection.revision;
                  return <label key={row.revision} className={`ef-practice-version-option ${checked ? "is-selected" : ""}`}>
                    <input type="radio" name="practice-work-version" checked={checked}
                      onChange={() => select({id:item.workflowId,revision:row.revision})} />
                    <b>v{row.revision}</b>
                    <span>{formatTime(row.createdAt)}</span>
                  </label>;
                })}
              </div>}
          </div>
        </article>;
      })}
    </div>
    <div className="ef-practice-pick-foot">
      <span>选中的版本会在提交时保存，之后修改作品不影响这次提交。</span>
      <Button variant="primary" size="32" disabled={!picked}
        onClick={() => picked && choose(answerSelection(selection.id,picked.revision,picked.name))}>
        {picked ? `选择 v${picked.revision}` : "选择版本"}
      </Button>
    </div>
  </>;
}

function formatTime(value?: string) {
  return value ? new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "未知";
}
