import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Button } from "@/shared/ui/Button";
import { TextField } from "@/shared/ui/Field";
import type { WorkflowSummaryV2 } from "@/features/workflow/domain/v2/types";
import type { WorkflowApiV2 } from "@/features/workflow/repository/v2/WorkflowApiV2";
import {
  loadServerStudentWorks, loadStudentWorks, pageStudentWorks, type StudentWorkCollection,
} from "../classroom/studentWorks";
import "./practice.css";

export function WorkChoices({ api, source, search, empty, children }: {
  api: WorkflowApiV2;
  source: "documents" | "portfolio";
  search?: [string, (value: string) => void];
  empty: ReactNode;
  children(items: WorkflowSummaryV2[]): ReactNode;
}) {
  const localSearch = useState("");
  const [query, setQuery] = search ?? localSearch;
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [collection, setCollection] = useState<StudentWorkCollection>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setCollection(undefined);
    // Fixed revisions come from the active workflow repository. Only a draft
    // switch can also restore a submitted work from the learner's portfolio.
    const request = source === "documents"
      ? loadServerStudentWorks(api).then(items => ({ items }))
      : loadStudentWorks(api);
    void request.then(result => { if (live) setCollection(result); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [api, source, refresh]);
  const result = useMemo(() => pageStudentWorks(collection?.items ?? [], query, page), [collection, query, page]);
  const retry = () => setRefresh(value => value + 1);

  return <>
    <TextField className="ef-practice-work-search" aria-label="搜索作品" placeholder="搜索作品" icon={<Search size={15} />}
      value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} />
    {collection?.warning && <p role="status">
      {collection.warning} <Button size="32" onClick={retry}>重试同步</Button>
    </p>}
    {failed ? <p role="alert">作品暂时无法加载，请重试。<Button size="32" onClick={retry}>重试</Button></p>
      : !collection ? <p role="status">正在加载作品…</p>
      : !result.items.length ? query.trim() ? <p>没有匹配的作品，可换个名称搜索。</p> : empty
      : <>
        {result.pages > 1 && <div className="ef-practice-work-pages">
          <Button size="32" disabled={result.page <= 1} onClick={() => setPage(result.page - 1)}>上一页</Button>
          <small aria-live="polite">第 {result.page}/{result.pages} 页 · 共 {result.total} 个作品</small>
          <Button size="32" disabled={result.page >= result.pages} onClick={() => setPage(result.page + 1)}>下一页</Button>
        </div>}
        <Fragment key={JSON.stringify([query, result.page])}>{children(result.items)}</Fragment>
      </>}
  </>;
}
