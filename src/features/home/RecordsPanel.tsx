import {Link,useLocation} from "react-router-dom";
import { Clock, History } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchRecords } from "@/features/records/recordsApi";
import { RECORD_TYPE_LABELS, formatRecordTimestamp, recordStatusLabel, recordTargets } from "@/features/records/recordsFormat";
import {browserTimeZone,type RecordsResponse} from "@/shared/learning/records";
import { PanelActions, PanelHeading, PanelNotice } from "./PanelActions";

/** The record overview lives beside the conversation; the page is one click away. */
export function RecordsPanel({ onClose }: { onClose(): void }) {
  const [data, setData] = useState<RecordsResponse | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const timeZone = browserTimeZone();
  const location=useLocation();

  useEffect(() => {
    let live = true;
    setError("");
    void fetchRecords({ types: [], courseId: null, range: "all", timeZone, limit: 8 }).then((value) => {
      if (live) setData(value);
    }).catch((reason) => {
      if (live) setError(reason instanceof Error ? reason.message : "记录暂时无法加载。");
    });
    return () => { live = false; };
  }, [retry, timeZone]);

  return <aside className="ef-object-panel" aria-label="记录面板">
    <PanelHeading icon={<History size={16} />} label="学习记录" title="最近发生的事" closeLabel="关闭记录面板" onClose={onClose} />
    <div className="ef-object-panel-body">
      {data ? <div className="ef-rec-panel-summary">
        <span><b>{data.summary.totalActivities}</b><small>次活动</small></span>
        <span><b>{data.summary.learningDays}</b><small>个学习日</small></span>
        <span><b>{data.summary.currentStreak}</b><small>连续天数</small></span>
      </div> : null}
      {error && <PanelNotice message={error} retry={() => setRetry((value) => value + 1)} />}
      {!data && !error ? <p className="ef-object-empty" role="status">正在读取学习记录…</p> : null}
      {data && !data.events.length ? <p className="ef-object-empty">还没有学习记录。</p> : null}
      {data?.events.length ? <ul className="ef-rec-panel-list">
        {data.events.map(event => {
          const {primary,choose,positions}=recordTargets(event);
          const target=(link:typeof primary,title:string)=><Link key={link.kind+link.to} to={link.to}
            state={{...link.state,returnTo:location.pathname+location.search+location.hash}}>{title}</Link>;
          return <li key={event.id}>
          <span className="ef-object-kicker">{RECORD_TYPE_LABELS[event.type]}</span>
          <strong>{primary && !choose?target(primary,event.title):event.title}</strong>
          {choose && <details><summary>选择章节</summary>{positions.map(link=>
            <div key={link.to}>{target(link,link.label)}</div>)}</details>}
          <small>{[event.courseTitle,event.meta.className].filter(Boolean).join(" · ")}</small>
          <small><Clock size={11} aria-hidden="true" />{formatRecordTimestamp(event.occurredAt, timeZone)} · {recordStatusLabel(event)}</small>
        </li>;})}
      </ul> : null}
    </div>
    <footer className="ef-object-panel-foot"><span>只显示你自己的记录</span><PanelActions expand={{ kind: "page", href: "/records" }} /></footer>
  </aside>;
}
